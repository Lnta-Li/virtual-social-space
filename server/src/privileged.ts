/* Host-side export file materializer.
 *
 * The packed archive zip lives in the space's blobs. Blob bytes are
 * real files on the host under <spaceDir>/blobs/objects/ (sharded
 * by sha256 of the blob key), but neither the relative blob URL nor
 * base64 chunks through an action can hand Muse the file body —
 * the URL only works inside the app, and megabytes of base64 would
 * flood the agent's conversation context. So the server asks this
 * privileged handler to locate the blob object file, verify its
 * size + SHA-256, and copy it to a friendly name in the owner's
 * Muse workspace (~/workspace/virtual-social-space-exports/) and
 * in <spaceDir>/exports/. The action then re-stats each candidate
 * path in a SEPARATE privileged call and only returns a path that
 * verifiably exists across calls (falling back to the blob object
 * path itself), so Muse can send that file as an attachment.
 *
 * Why not write the zip chunk by chunk across many privileged
 * calls (the previous design)? In production those writes did not
 * persist between calls: getExportPackageFile failed with
 * ENOENT at the finish stat even though every chunk write had
 * reported success and the exports directory existed. Each
 * privileged call runs as its own host process, so materialization
 * must complete inside ONE call and be verified from another.
 *
 * Safety: exportId must be the 32-hex session id, fileName a plain
 * .zip basename, blobKey exactly exports/<exportId>.zip; copies
 * only ever land in the two exports directories above, and
 * statWorkspaceFile only stats paths inside ~/workspace. Only
 * owner-only actions declare these contracts. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile, mkdir, readdir, stat, unlink, writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  definePrivilegedContracts, definePrivilegedHandlers, z,
} from "@hatch/space-sdk";

// NOTE: the build copies the definePrivilegedContracts argument
// verbatim into the generated @space/privileged contract module,
// so every schema must be written inline here — no references to
// helper constants defined in this file.
export const exportFileContracts = definePrivilegedContracts({
  materializeExportFile: {
    request: z.object({
      exportId: z.string().regex(/^[a-f0-9]{32}$/),
      fileName: z.string().trim().min(5).max(200),
      blobKey: z.string().regex(/^exports\/[a-f0-9]{32}\.zip$/),
      expectedSizeBytes: z.number().int().positive(),
      expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    }),
    response: z.object({
      sourcePath: z.string(),
      workspacePath: z.string().nullable(),
      spacePath: z.string().nullable(),
      sizeBytes: z.number(),
      sha256: z.string(),
    }),
    timeoutMs: 120_000,
  },
  writeExportFile: {
    request: z.object({
      exportId: z.string().regex(/^[a-f0-9]{32}$/),
      fileName: z.string().trim().min(5).max(200),
      chunks: z.array(z.string().min(1).max(900_000)).min(1).max(500),
      expectedSizeBytes: z.number().int().positive(),
      expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
    }),
    response: z.object({
      filePath: z.string(),
      sizeBytes: z.number(),
      sha256: z.string(),
      ok: z.boolean(),
    }),
    timeoutMs: 120_000,
  },
  statWorkspaceFile: {
    request: z.object({
      filePath: z.string().min(1).max(1000),
    }),
    response: z.object({
      exists: z.boolean(),
      filePath: z.string(),
      sizeBytes: z.number(),
    }),
    timeoutMs: 30_000,
  },
  statExportFile: {
    request: z.object({
      exportId: z.string().regex(/^[a-f0-9]{32}$/),
      fileName: z.string().trim().min(5).max(200),
    }),
    response: z.object({
      exists: z.boolean(),
      filePath: z.string(),
      sizeBytes: z.number(),
    }),
    timeoutMs: 30_000,
  },
  deleteExportFile: {
    request: z.object({
      exportId: z.string().regex(/^[a-f0-9]{32}$/),
      fileName: z.string().trim().min(5).max(200),
    }),
    response: z.object({ ok: z.boolean() }),
    timeoutMs: 30_000,
  },
});

function workspaceDir(): string {
  return join(homedir(), "workspace");
}

function exportsDir(): string {
  return join(workspaceDir(), "virtual-social-space-exports");
}

/** Friendly on-disk name for one export package. Throws on
    anything that is not a plain .zip basename. */
function exportFileName(exportId: string, fileName: string): string {
  const base = basename(fileName.replace(/\\/g, "/"));
  if (
    base !== fileName
    || !base.toLowerCase().endsWith(".zip")
    || base.includes("..")
    || /[\u0000-\u001f]/.test(base)
  ) {
    throw new Error("导出文件名不合法");
  }
  const stem = base.slice(0, -".zip".length);
  return `${stem}-${exportId.slice(0, 8)}.zip`;
}

function exportFilePath(exportId: string, fileName: string): string {
  const dir = exportsDir();
  const path = resolve(join(dir, exportFileName(exportId, fileName)));
  if (!path.startsWith(resolve(dir) + sep)) {
    throw new Error("导出文件路径不合法");
  }
  return path;
}

async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

async function fileSize(path: string): Promise<number | null> {
  try {
    const info = await stat(path);
    return info.isFile() ? info.size : null;
  } catch {
    return null;
  }
}

/** Candidate space directories that might hold this space's blobs:
    relative to this bundle (server/dist/privileged.js in the space
    dir), relative to the process cwd, and every space under
    ~/workspace/ts-spaces/. The blob object name is the sha256 of
    the blob key, so scanning sibling spaces cannot pick up a
    different package — only this export's exact bytes match. */
async function candidateSpaceDirs(): Promise<string[]> {
  const dirs = new Set<string>();
  const addAncestors = (start: string) => {
    let dir = resolve(start);
    for (let i = 0; i < 4; i++) {
      dirs.add(dir);
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  };
  try {
    addAncestors(dirname(fileURLToPath(import.meta.url)));
  } catch { /* bundle location unknown; other candidates remain */ }
  addAncestors(process.cwd());
  try {
    const spacesRoot = join(workspaceDir(), "ts-spaces");
    for (const entry of await readdir(spacesRoot)) {
      dirs.add(join(spacesRoot, entry));
    }
  } catch { /* no ts-spaces dir visible from here */ }
  return [...dirs];
}

/** Locate the export zip's blob object file on the host. */
async function locateBlobObject(
  blobKey: string,
): Promise<{ sourcePath: string; spaceDir: string } | null> {
  const objectId = createHash("sha256").update(blobKey).digest("hex");
  for (const spaceDir of await candidateSpaceDirs()) {
    const candidates = [
      join(spaceDir, "blobs", "objects", objectId.slice(0, 2), objectId),
      join(spaceDir, "blobs", "objects", blobKey),
    ];
    for (const candidate of candidates) {
      if ((await fileSize(candidate)) !== null) {
        return { sourcePath: resolve(candidate), spaceDir };
      }
    }
  }
  return null;
}

/** Copy source to dest and verify the copy's size + SHA-256, all
    inside this one privileged call. Null when the copy fails. */
async function copyVerified(
  sourcePath: string, destPath: string,
  expectedSizeBytes: number, expectedSha256: string,
): Promise<string | null> {
  try {
    await mkdir(dirname(destPath), { recursive: true });
    await copyFile(sourcePath, destPath);
    if ((await fileSize(destPath)) !== expectedSizeBytes) return null;
    if ((await sha256OfFile(destPath)) !== expectedSha256) return null;
    return destPath;
  } catch {
    return null;
  }
}

export const exportFileHandlers = definePrivilegedHandlers(
  exportFileContracts,
  {
    async materializeExportFile(args) {
      if (args.blobKey !== `exports/${args.exportId}.zip`) {
        throw new Error("导出文件标识不合法");
      }
      const located = await locateBlobObject(args.blobKey);
      if (!located) {
        throw new Error("blob-object-not-found");
      }
      const { sourcePath, spaceDir } = located;
      const sizeBytes = await fileSize(sourcePath);
      if (sizeBytes === null || sizeBytes !== args.expectedSizeBytes) {
        throw new Error("blob-object-size-mismatch");
      }
      const sha256 = await sha256OfFile(sourcePath);
      if (args.expectedSha256 !== null && args.expectedSha256 !== sha256) {
        throw new Error("blob-object-sha-mismatch");
      }
      const name = exportFileName(args.exportId, args.fileName);
      const workspacePath = await copyVerified(
        sourcePath, exportFilePath(args.exportId, args.fileName),
        sizeBytes, sha256);
      const spaceDest = resolve(join(spaceDir, "exports", name));
      const spacePath = spaceDest.startsWith(resolve(spaceDir) + sep)
        ? await copyVerified(sourcePath, spaceDest, sizeBytes, sha256)
        : null;
      return { sourcePath, workspacePath, spacePath, sizeBytes, sha256 };
    },
    async writeExportFile(args) {
      const filePath = exportFilePath(args.exportId, args.fileName);
      await mkdir(exportsDir(), { recursive: true });
      const bytes = Buffer.concat(
        args.chunks.map((chunk) => Buffer.from(chunk, "base64")));
      await writeFile(filePath, bytes);
      const sizeBytes = (await fileSize(filePath)) ?? 0;
      const sha256 = await sha256OfFile(filePath);
      const ok = sizeBytes === args.expectedSizeBytes
        && (args.expectedSha256 === null || args.expectedSha256 === sha256);
      if (!ok) await unlink(filePath).catch(() => undefined);
      return { filePath, sizeBytes, sha256, ok };
    },
    async statWorkspaceFile(args) {
      const filePath = resolve(args.filePath);
      const root = resolve(workspaceDir());
      if (!filePath.startsWith(root + sep)) {
        return { exists: false, filePath, sizeBytes: 0 };
      }
      const sizeBytes = await fileSize(filePath);
      return {
        exists: sizeBytes !== null,
        filePath,
        sizeBytes: sizeBytes ?? 0,
      };
    },
    async statExportFile(args) {
      const filePath = exportFilePath(args.exportId, args.fileName);
      const sizeBytes = await fileSize(filePath);
      return {
        exists: sizeBytes !== null,
        filePath,
        sizeBytes: sizeBytes ?? 0,
      };
    },
    async deleteExportFile(args) {
      const filePath = exportFilePath(args.exportId, args.fileName);
      await unlink(filePath).catch(() => undefined);
      return { ok: true };
    },
  },
);
