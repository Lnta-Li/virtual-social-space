import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, bytesToBase64, fileToBase64, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  Archive, Ban, BookHeart, Bookmark, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, Clapperboard, ClipboardPaste, Coffee, Copy, Crown, Download, Eraser, ExternalLink, FileText, Heart,
  ImagePlus, Images, Languages, MapPin, Maximize, MessageCircle, Mic, Minus, NotebookPen, Plus, Package, Pause, Play, RotateCcw, ScanFace, Search, Send, Settings as SettingsIcon,
  Sparkles, Stamp, ThumbsDown, Trash2, User, UserPlus, Users, Volume2, VolumeX, Wand2, X, ZoomIn, ZoomOut
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  getSoundPrefs, installGlobalSounds, playSound, setSoundPrefs,
  type SoundVolume,
} from "./sound";

const FIELDS = actionFields<typeof Actions>();

// System failure notices in Chinese, never raw English: keep the
// server's own Chinese message when there is one, otherwise say
// plainly that the result could not be confirmed.
setFailureNoticeText((_error, message) =>
  /[\u4e00-\u9fff]/.test(message)
    ? message
    : "操作没能确认结果，检查一下网络再试一次");

// First-open friend generation, single-flighted at module scope so
// remounts / double effects / a second tab in this page can never
// fire parallel bootstrap requests. (The server also claims the
// generation atomically; this is the second line of defence.)
let bootstrapFlight: Promise<void> | null = null;

/** Image/video files carried by a paste event (Ctrl+V on desktop,
    long-press → 粘贴 on mobile). Empty for a plain-text paste, so
    callers only preventDefault when files are actually present and
    text pasting is never disturbed. */
function pastedFiles(
  e: ReactClipboardEvent, kinds: Array<"image" | "video">,
): File[] {
  const dt = e.clipboardData;
  if (!dt) return [];
  const listed = Array.from(dt.files ?? []);
  const files = listed.length ? listed
    : Array.from(dt.items ?? [])
      .filter((i) => i.kind === "file")
      .map((i) => i.getAsFile())
      .filter((f): f is File => !!f);
  return files.filter((f) => kinds.some((k) => f.type.startsWith(`${k}/`)));
}

/** Read image files straight from the clipboard — the tap-to-paste
    path for spots with no text input to long-press (the archive
    image fields). Throws when the browser won't allow it. */
async function readClipboardImageFiles(): Promise<File[]> {
  if (!navigator.clipboard?.read) throw new Error("unsupported");
  const items = await navigator.clipboard.read();
  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (!type) continue;
    const blob = await item.getType(type);
    files.push(new File([blob],
      `粘贴图片.${type.split("/")[1] ?? "png"}`, { type }));
  }
  return files;
}

type Home = ApiResponse<typeof api, "getHome">;
type Friend = Home["friends"][number];
type Moment = Home["moments"][number];
type Card = Home["pool"][number];
type Application = Home["applications"][number];

type Relationship = Friend["relationship"];
const RELATIONSHIP_LABEL: Record<Relationship, string> = {
  stranger: "陌生人", acquaintance: "初识", friend: "朋友",
  bestie: "死党", lover: "情侣", ex: "前任", master_servant: "主仆",
};
const RELATIONSHIP_DESC: Record<Relationship, string> = {
  stranger: "刚加上好友，还在慢慢认识",
  acquaintance: "聊过一些，开始熟起来了",
  friend: "已经是能分享日常的朋友了",
  bestie: "无话不谈的死党交情",
  lover: "确认过关系的情侣",
  ex: "曾经在一起过，现在是前任",
  master_servant: "你是主人，TA对你的要求言出必从",
};
const RELATIONSHIP_BG: Record<Relationship, string> = {
  stranger: "#e8ddc4", acquaintance: "#c2dcea", friend: "#cfe6c8",
  bestie: "#f2d98c", lover: "#f4b8c8", ex: "#d8cfe0",
  master_servant: "#f0c297",
};

/** Scrapbook sticker showing the relationship stage (or blocked). */
function RelationshipSticker({ friend, className = "" }: {
  friend: Pick<Friend, "relationship" | "blocked">; className?: string;
}) {
  if (friend.blocked) {
    return (
      <span className={`sticker bg-[var(--stamp)] text-white font-hand ${className}`}>
        <Ban size={12} />已拉黑
      </span>
    );
  }
  return (
    <span className={`sticker text-[#5b4632] font-hand ${className}`}
      style={{ background: RELATIONSHIP_BG[friend.relationship] }}>
      {friend.relationship === "lover" && <Heart size={12} fill="currentColor" className="text-[var(--accent-deep)]" />}
      {friend.relationship === "master_servant" && <Crown size={12} className="text-[#9a5b1e]" />}
      {RELATIONSHIP_LABEL[friend.relationship]}
    </span>
  );
}

type LanguageInfo = Friend["language"];

/** Small sticker for a non-native friend's language tier. */
function LanguageSticker({ language, className = "" }: {
  language: LanguageInfo; className?: string;
}) {
  if (language.chineseLevel === "native") return null;
  const label = language.chineseLevel === "native_first"
    ? `主要说${language.nativeLanguage}`
    : `${language.nativeLanguage} · ${language.levelLabel}`;
  return (
    <span className={`sticker bg-[#dbe9f2] text-[#41657a] font-hand ${className}`}>
      <Languages size={12} />{label}
    </span>
  );
}

/** Tap-to-view Chinese translation under native-language text. */
function TranslationToggle({ translation, className = "", stopDrag = false, overlay = false }: {
  translation: string | null | undefined; className?: string;
  stopDrag?: boolean; overlay?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!translation?.trim()) return null;
  return (
    <div className={className}>
      <button type="button" aria-expanded={open}
        aria-label={open ? "收起翻译" : "查看翻译"}
        onPointerDown={stopDrag ? (e) => e.stopPropagation() : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        className="inline-flex items-center gap-1 text-xs text-[var(--sky)] font-hand underline decoration-dashed underline-offset-4 min-h-8 py-1">
        <Languages size={13} />{open ? "收起翻译" : "查看翻译"}
      </button>
      {open && (
        <p className={overlay
          ? "absolute left-0 right-0 bottom-full mb-1 z-20 max-h-36 overflow-y-auto rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)] shadow-lg px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words"
          : "mt-1 rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words"}>
          {translation}
        </p>
      )}
    </div>
  );
}

const TAPE = ["washi-pink", "washi-mint", "washi-lemon", "washi-sky"] as const;
const AVATAR_BG = ["#f4b8c8", "#b7d8b0", "#f2d98c", "#a9cbdd", "#e5c6e8", "#f6c39a"];

function tape(seed: number) { return TAPE[Math.abs(seed) % TAPE.length]; }

/** The app shell never scrolls as a page: <main id="app-scroll">
    is the one scrolling region (chat swaps it for its own message
    list), so headers/composers/nav can never be dragged around by
    overscroll. Anything that used to scroll the window scrolls
    this region instead. */
function scrollAppToTop() {
  document.getElementById("app-scroll")
    ?.scrollTo({ top: 0, behavior: "auto" });
}
function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m}分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}小时前`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}天前`;
  return new Date(iso).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
}
function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const yest = new Date(today.getTime() - 86400000).toDateString() === d.toDateString();
  if (same) return `今天 ${clock(iso)}`;
  if (yest) return `昨天 ${clock(iso)}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${clock(iso)}`;
}

function Avatar({ friend, size = 48 }: { friend: { id: number; name: string; avatarUrl: string | null }; size?: number }) {
  if (friend.avatarUrl) {
    return (
      <img src={friend.avatarUrl} alt={`${friend.name}的头像`} width={size} height={size}
        className="shrink-0 rounded-full object-cover border-2 border-[var(--surface)] shadow-md"
        style={{ width: size, height: size }} />
    );
  }
  return (
    <div aria-label={`${friend.name}的头像`} className="font-hand shrink-0 rounded-full border-2 border-[var(--surface)] shadow-md flex items-center justify-center text-[#5b4632]"
      style={{ width: size, height: size, background: AVATAR_BG[Math.abs(friend.id) % AVATAR_BG.length], fontSize: size * 0.42 }}>
      {friend.name.slice(0, 1)}
    </div>
  );
}

function Washi({ seed, className = "", rotate = -4 }: { seed: number; className?: string; rotate?: number }) {
  return <span aria-hidden className={`washi ${tape(seed)} ${className}`} style={{ transform: `rotate(${rotate}deg)` }} />;
}

function PageTitle({ title, sub, seed = 0 }: { title: string; sub: string; seed?: number }) {
  const now = new Date();
  return (
    <header className="relative pt-5 pb-3 px-1">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="font-hand text-3xl leading-none tracking-wide">{title}</h1>
          <p className="text-sm text-[var(--dim)] mt-1.5">{sub}</p>
        </div>
        <div className="text-right shrink-0">
          <div className="font-latin text-2xl leading-none text-[var(--accent-deep)]">
            {now.getFullYear()}.{now.getMonth() + 1}.{now.getDate()}
          </div>
          <div className="text-xs text-[var(--dim)] mt-1">
            {"周日周一周二周三周四周五周六".slice(now.getDay() * 2, now.getDay() * 2 + 2)} · 宜交朋友
          </div>
        </div>
      </div>
      <div className="stitch mt-3 relative">
        <Washi seed={seed} className="-top-3 right-10" rotate={3} />
      </div>
    </header>
  );
}

/* ---------------- scroll regions: hidden bars + edge fades ---------------- */

/**
 * A scrollable region with no native scrollbar; gradient fades on the
 * edges that still have hidden content (they vanish at the ends).
 * Horizontal rails also support mouse drag-to-scroll and wheel-to-side.
 * The chat log opts out of fades and keeps its thin styled scrollbar.
 */
function ScrollFade({ axis, className = "", innerClassName = "", ariaLabel, fade = true, dragScroll = false, ref, children }: {
  axis: "x" | "y";
  className?: string;
  innerClassName?: string;
  ariaLabel?: string;
  fade?: boolean;
  dragScroll?: boolean;
  ref?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const update = useCallback(() => {
    const el = innerRef.current;
    if (!el) return;
    const pos = axis === "x" ? el.scrollLeft : el.scrollTop;
    const size = axis === "x" ? el.clientWidth : el.clientHeight;
    const total = axis === "x" ? el.scrollWidth : el.scrollHeight;
    setEdges((prev) => {
      const next = { start: pos > 4, end: pos + size < total - 4 };
      return prev.start === next.start && prev.end === next.end ? prev : next;
    });
  }, [axis]);

  useEffect(() => { update(); });
  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, [update]);

  // Vertical wheel scrolls a horizontal rail sideways (until its end,
  // then the page takes over again).
  useEffect(() => {
    const el = innerRef.current;
    if (!el || axis !== "x") return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      const next = Math.max(0, Math.min(max, el.scrollLeft + e.deltaY));
      if (next === el.scrollLeft) return;
      e.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [axis]);

  const dragRef = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragScroll || e.pointerType === "touch") return;
    const el = innerRef.current;
    if (!el) return;
    dragRef.current = { startX: e.clientX, startLeft: el.scrollLeft, moved: false };
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.startX;
      if (Math.abs(dx) > 6) drag.moved = true;
      if (drag.moved) el.scrollLeft = drag.startLeft - dx;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (dragRef.current?.moved) {
        suppressClickRef.current = true;
        window.setTimeout(() => { suppressClickRef.current = false; }, 120);
      }
      dragRef.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div className={`relative ${className}`}>
      <div
        ref={(el) => {
          innerRef.current = el;
          if (ref) ref.current = el;
        }}
        aria-label={ariaLabel}
        onPointerDown={onPointerDown}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            e.preventDefault();
            e.stopPropagation();
            suppressClickRef.current = false;
          }
        }}
        className={`${axis === "x" ? "overflow-x-auto" : "overflow-y-auto"} ${dragScroll ? "drag-scroll select-none" : ""} ${innerClassName}`}
      >
        {children}
      </div>
      {fade && axis === "x" && (
        <>
          <div aria-hidden className={`scroll-fade-edge scroll-fade-left ${edges.start ? "is-visible" : ""}`} />
          <div aria-hidden className={`scroll-fade-edge scroll-fade-right ${edges.end ? "is-visible" : ""}`} />
        </>
      )}
      {fade && axis === "y" && (
        <>
          <div aria-hidden className={`scroll-fade-edge scroll-fade-top ${edges.start ? "is-visible" : ""}`} />
          <div aria-hidden className={`scroll-fade-edge scroll-fade-bottom ${edges.end ? "is-visible" : ""}`} />
        </>
      )}
    </div>
  );
}

/** Top/bottom gradient fades for the shell's scrolling region. */
function PageScrollFades({ scrollRef }: {
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const updateRef = useRef<() => void>(() => undefined);
  useEffect(() => { updateRef.current(); });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollHeight - el.clientHeight;
      const y = el.scrollTop;
      setEdges((prev) => {
        const next = { top: y > 8, bottom: max > 8 && y < max - 8 };
        return prev.top === next.top && prev.bottom === next.bottom ? prev : next;
      });
    };
    updateRef.current = update;
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, [scrollRef]);
  return (
    <>
      <div aria-hidden className={`page-fade page-fade-top ${edges.top ? "is-visible" : ""}`} />
      <div aria-hidden className={`page-fade page-fade-bottom ${edges.bottom ? "is-visible" : ""}`} />
    </>
  );
}

/* ---------------- photo lightbox （点击看大图） ---------------- */

type LightboxItem = {
  id?: number; src: string; alt: string; caption?: string;
  /** Videos play in the same preview stage as photos, with the
      custom scrapbook player; galleries may mix both kinds. */
  kind?: "image" | "video";
  poster?: string | null;
  /** data-lightbox-anchor value of this photo in the page underneath,
      so closing/stepping can scroll back to exactly this photo. */
  anchor?: string;
  /** Base filename (no extension) for 保存图片， e.g. 角色名-20260101. */
  saveName?: string;
};

/** 「角色名-日期」 base filename for saving a photo. */
function photoSaveBase(name: string, dateIso?: string): string {
  const d = dateIso ? new Date(dateIso) : new Date();
  const ymd = Number.isNaN(d.getTime())
    ? ""
    : `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const clean = name.replace(/[\\/:*?"<>|\s]+/g, "").slice(0, 24) || "照片";
  return ymd ? `${clean}-${ymd}` : clean;
}

const LightboxContext = createContext<{
  open: (items: LightboxItem[], index: number, onLocate?: (item: LightboxItem) => void) => void;
}>({ open: () => undefined });
function useLightbox() { return useContext(LightboxContext); }

function LightboxProvider({ children, toast }: { children: ReactNode; toast: (msg: string) => void }) {
  const [state, setState] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  // Custom locate for surfaces where scrolling is not enough
  // (e.g. the add-friend deck must flip to that card).
  const locateRef = useRef<((item: LightboxItem) => void) | null>(null);

  /** Move the page underneath to this photo. Missing/unloaded target
      (deleted, not rendered yet) leaves the page where it is. */
  const locate = useCallback((item: LightboxItem, highlight: boolean) => {
    try { locateRef.current?.(item); } catch { /* keep position */ }
    if (!item.anchor) return;
    const el = document.querySelector<HTMLElement>(`[data-lightbox-anchor="${item.anchor}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: highlight ? "smooth" : "auto", block: "center" });
    if (highlight) {
      el.classList.remove("lightbox-locate-flash");
      // restart the flash animation even if it ran before
      void el.offsetWidth;
      el.classList.add("lightbox-locate-flash");
      window.setTimeout(() => el.classList.remove("lightbox-locate-flash"), 1700);
    }
  }, []);

  const open = useCallback((items: LightboxItem[], index: number, onLocate?: (item: LightboxItem) => void) => {
    if (items.length === 0) return;
    playSound("pop");
    locateRef.current = onLocate ?? null;
    setState({ items, index: Math.max(0, Math.min(items.length - 1, index)) });
  }, []);
  const close = useCallback(() => {
    playSound("close");
    const cur = stateRef.current;
    const item = cur?.items[cur.index];
    setState(null);
    if (item) {
      // Wait for the overlay to unmount and body scroll to unlock,
      // then land exactly on the photo last viewed, with a flash.
      requestAnimationFrame(() => requestAnimationFrame(() => locate(item, true)));
    }
  }, [locate]);
  const step = useCallback((dir: 1 | -1) => {
    const cur = stateRef.current;
    if (!cur || cur.items.length === 0) return;
    playSound("swipe");
    const nextIndex = (cur.index + dir + cur.items.length) % cur.items.length;
    setState({ ...cur, index: nextIndex });
    const item = cur.items[nextIndex];
    // Keep the page underneath in sync while flipping, so it is
    // already at the right photo whenever the preview closes.
    if (item) requestAnimationFrame(() => locate(item, false));
  }, [locate]);
  return (
    <LightboxContext.Provider value={{ open }}>
      {children}
      {state && (
        <LightboxOverlay items={state.items} index={state.index} onClose={close} onStep={step} toast={toast} />
      )}
    </LightboxContext.Provider>
  );
}

/** Save a photo/video to the device. On touch devices the system
    share sheet is the reliable route into the album （选「保存图片/
    保存视频」); on desktop it downloads a file named 角色名-日期.
    Resolves false when the user dismissed the sheet (not a failure,
    say nothing) or when saving failed (already toasted). */
async function saveMediaToDevice(
  src: string, base: string, kind: "image" | "video",
  toast: (msg: string) => void,
): Promise<boolean> {
  const label = kind === "video" ? "保存视频" : "保存图片";
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    const blob = await res.blob();
    const extByType: Record<string, string> = {
      "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
      "image/gif": "gif", "image/avif": "avif",
      "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
    };
    const ext = extByType[blob.type]
      ?? src.split("?")[0]?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
      ?? (kind === "video" ? "mp4" : "jpg");
    const filename = `${base}.${ext}`;
    const file = new File([blob], filename,
      { type: blob.type || (kind === "video" ? "video/mp4" : "image/jpeg") });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files: File[]; title?: string }) => Promise<void>;
    };
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    if (coarse && nav.share && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: filename });
        toast(`在系统菜单里选「${label}」，就存进相册啦`);
        return true;
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return false;
        // Share unavailable after all: fall through to download.
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast(coarse
      ? "开始下载了，去下载文件夹看看"
      : `已保存为 ${filename}，去下载文件夹看看`);
    return true;
  } catch {
    toast(kind === "video"
      ? "保存没成功，检查一下网络再点一次"
      : "保存没成功，长按图片试试，或检查一下网络再点一次");
    return false;
  }
}

function LightboxOverlay({ items, index, onClose, onStep, toast }: {
  items: LightboxItem[]; index: number; onClose: () => void; onStep: (dir: 1 | -1) => void;
  toast: (msg: string) => void;
}) {
  const item = items[index] ?? items[0]!;
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  // Video stage chrome (caption / close / side arrows) follows the
  // player's own control visibility: hover or touch shows it,
  // leaving or idling while playing fades it out of the video's way.
  const [chromeVisible, setChromeVisible] = useState(true);
  const playerControlsRef = useRef<{ poke: () => void; hide: () => void } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number; startY: number; baseX: number; baseY: number;
    pinchDist: number; pinchScale: number; moved: number;
    pinchCenterX: number; pinchCenterY: number;
  } | null>(null);

  // Reset zoom/pan and load state whenever the shown photo changes.
  useEffect(() => {
    setScale(1); setOffset({ x: 0, y: 0 }); setLoaded(false); setFailed(false);
    setSaving(false); setChromeVisible(true);
    pointers.current.clear(); gesture.current = null;
  }, [item.src]);

  const isVideo = item.kind === "video";
  /** Save the original photo/video to the device (long-pressing a
      photo also works — the native callout menu stays enabled). */
  const saveMedia = async () => {
    if (saving || failed) return;
    setSaving(true);
    const base = item.saveName
      ?? photoSaveBase((item.caption ?? item.alt).split("·")[0]?.trim()
        || (isVideo ? "视频" : "照片"));
    await saveMediaToDevice(item.src, base, isVideo ? "video" : "image", toast);
    setSaving(false);
  };

  useEffect(() => {
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && items.length > 1) onStep(1);
      if (e.key === "ArrowLeft" && items.length > 1) onStep(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [items.length, onClose, onStep]);

  const clampOffset = (x: number, y: number, s: number) => {
    const maxX = ((s - 1) * window.innerWidth) / 2 + 40;
    const maxY = ((s - 1) * window.innerHeight) / 2 + 40;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };
  const applyScale = (next: number) => {
    const s = Math.max(1, Math.min(4, next));
    setScale(s);
    if (s <= 1.01) setOffset({ x: 0, y: 0 });
    else setOffset((o) => clampOffset(o.x, o.y, s));
  };
  // Zoom anchored at a screen point (pinch midpoint / cursor), so
  // the detail under your fingers stays under your fingers instead
  // of being pushed out of frame by centre-anchored scaling.
  const anchoredOffset = (
    anchorX: number, anchorY: number,
    baseScale: number, baseOffset: { x: number; y: number }, nextScale: number,
  ) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return baseOffset;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const px = (anchorX - cx - baseOffset.x) / baseScale;
    const py = (anchorY - cy - baseOffset.y) / baseScale;
    return clampOffset(anchorX - cx - nextScale * px, anchorY - cy - nextScale * py, nextScale);
  };
  const applyScaleAt = (next: number, clientX: number, clientY: number) => {
    const s = Math.max(1, Math.min(4, next));
    if (s <= 1.01) { setScale(s); setOffset({ x: 0, y: 0 }); return; }
    setOffset(anchoredOffset(clientX, clientY, scale, offset, s));
    setScale(s);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    if (pts.length === 2) {
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      gesture.current = {
        startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y,
        pinchDist: Math.hypot(a.x - b.x, a.y - b.y), pinchScale: scale, moved: 99,
        pinchCenterX: (a.x + b.x) / 2, pinchCenterY: (a.y + b.y) / 2,
      };
    } else if (pts.length === 1) {
      gesture.current = {
        startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y,
        pinchDist: 0, pinchScale: scale, moved: 0,
        pinchCenterX: e.clientX, pinchCenterY: e.clientY,
      };
    }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const pts = [...pointers.current.values()];
    if (pts.length === 2 && g.pinchDist > 0) {
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const s = Math.max(1, Math.min(4, g.pinchScale * (dist / g.pinchDist)));
      setScale(s);
      if (s <= 1.01) setOffset({ x: 0, y: 0 });
      else {
        setOffset(anchoredOffset(
          g.pinchCenterX, g.pinchCenterY, g.pinchScale,
          { x: g.baseX, y: g.baseY }, s));
      }
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    g.moved = Math.max(g.moved, Math.hypot(dx, dy));
    if (scale > 1.01) setOffset(clampOffset(g.baseX + dx, g.baseY + dy, scale));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    const wasSingle = pointers.current.size === 1;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 1) {
      // One pinch finger lifted: rebase the gesture on the remaining
      // finger at the current offset, or the photo jumps by the
      // distance between the old start point and this finger.
      const remaining = [...pointers.current.values()][0]!;
      gesture.current = {
        startX: remaining.x, startY: remaining.y,
        baseX: offset.x, baseY: offset.y,
        pinchDist: 0, pinchScale: scale, moved: 99,
        pinchCenterX: remaining.x, pinchCenterY: remaining.y,
      };
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    if (!g || !wasSingle) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    // Swipe sideways to flip through the gallery (only when not zoomed).
    if (scale <= 1.01 && items.length > 1 && Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      onStep(dx < 0 ? 1 : -1);
      return;
    }
    // Tap on the dark backdrop (not the photo itself) closes.
    if (g.moved < 8 && e.target === stageRef.current) onClose();
  };

  const navBtn = "btn-hand !border-white/50 bg-black/45 text-white w-11 h-11 flex items-center justify-center shrink-0 backdrop-blur-sm";
  const chromeFade = `transition-opacity duration-200 ${chromeVisible ? "opacity-100" : "pointer-events-none opacity-0"}`;
  return (
    <div role="dialog" aria-modal="true" aria-label={`${isVideo ? "视频预览" : "大图预览"}：${item.alt}`}
      className={`lightbox-in fixed inset-0 z-[80] bg-black text-white flex flex-col ${isVideo && !chromeVisible ? "cursor-none" : ""}`}
      onMouseMove={isVideo ? () => playerControlsRef.current?.poke() : undefined}
      onMouseLeave={isVideo ? () => playerControlsRef.current?.hide() : undefined}>
      <div className={`flex items-center gap-2 px-4 pt-safe ${isVideo ? `absolute inset-x-0 top-0 z-30 ${chromeFade}` : ""}`}>
        <span className="font-hand text-base pt-3 truncate flex-1 [text-shadow:0_1px_8px_rgba(0,0,0,0.8)]">{item.caption ?? item.alt}</span>
        {items.length > 1 && (
          <span className="pt-3 text-sm text-white/70 shrink-0">{index + 1} / {items.length}</span>
        )}
        <button ref={closeRef} type="button" aria-label={isVideo ? "关闭视频预览" : "关闭大图"} onClick={onClose}
          className={`${navBtn} mt-3`}><X size={20} /></button>
      </div>

      <div ref={stageRef}
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden"
        style={{ touchAction: "none", cursor: isVideo ? "default" : scale > 1.01 ? "grab" : "zoom-in" }}
        onPointerDown={isVideo ? undefined : onPointerDown}
        onPointerMove={isVideo ? undefined : onPointerMove}
        onPointerUp={isVideo ? undefined : onPointerUp}
        onPointerCancel={isVideo ? undefined : onPointerUp}
        onDoubleClick={isVideo ? undefined : (e) => {
          if (scale > 1.01) applyScale(1);
          else applyScaleAt(2.5, e.clientX, e.clientY);
        }}
        onWheel={isVideo ? undefined
          : (e) => applyScaleAt(scale * (e.deltaY < 0 ? 1.15 : 0.87), e.clientX, e.clientY)}>
        {!isVideo && !loaded && !failed && (
          <p className="absolute font-hand text-lg text-white/80 pointer-events-none">照片加载中…</p>
        )}
        {isVideo ? (
          <VideoPlayer key={item.src} variant="stage" autoPlay
            src={item.src} poster={item.poster} label={item.alt}
            saveName={item.saveName} toast={toast}
            controlsRef={playerControlsRef}
            onControlsVisibleChange={setChromeVisible}
            onSwipe={items.length > 1 ? (dir) => onStep(dir) : undefined} />
        ) : failed ? (
          <div className="text-center px-6">
            <Camera size={40} className="mx-auto text-white/60" />
            <p className="font-hand text-xl mt-3">这张照片暂时打不开</p>
            <p className="text-sm text-white/70 mt-1.5">可能是网络小状况，关掉再点一次试试。</p>
            <button type="button" onClick={onClose}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2 mt-5">关闭</button>
          </div>
        ) : (
          <img key={item.src} src={item.src} alt={item.alt} draggable={false}
            onLoad={() => setLoaded(true)} onError={() => setFailed(true)}
            className="max-w-full max-h-full object-contain"
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
              opacity: loaded ? 1 : 0,
              transition: pointers.current.size > 0 ? "none" : "transform .22s ease, opacity .2s ease",
              // Long-press must keep the native save menu （保存图片）.
              WebkitTouchCallout: "default",
            }} />
        )}
        {items.length > 1 && (
          <>
            <button type="button" aria-label={isVideo ? "上一个" : "上一张照片"} onClick={() => onStep(-1)}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              className={`${navBtn} absolute left-3 top-1/2 z-30 -translate-y-1/2 ${isVideo ? chromeFade : ""}`}><ChevronLeft size={22} /></button>
            <button type="button" aria-label={isVideo ? "下一个" : "下一张照片"} onClick={() => onStep(1)}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              className={`${navBtn} absolute right-3 top-1/2 z-30 -translate-y-1/2 ${isVideo ? chromeFade : ""}`}><ChevronRight size={22} /></button>
          </>
        )}
      </div>

      {/* Video gets the full stage height: its download lives in the
          player's own control bar, so no footer row squeezes it. */}
      {!isVideo && (
        <div className="px-4 pb-safe">
          <div className="flex items-center justify-center gap-3 pb-4 pt-2">
            <button type="button" aria-label="缩小照片" onClick={() => applyScale(scale / 1.4)}
              disabled={scale <= 1.01} className={navBtn}><ZoomOut size={19} /></button>
            <span className="text-sm text-white/80 w-12 text-center">{Math.round(scale * 100)}%</span>
            <button type="button" aria-label="放大照片" onClick={() => applyScale(scale * 1.4)}
              disabled={scale >= 3.99} className={navBtn}><ZoomIn size={19} /></button>
            <button type="button" aria-label="保存图片"
              onClick={() => void saveMedia()}
              disabled={saving || failed || !loaded}
              className="btn-hand !border-white/50 bg-[var(--accent)] text-[var(--on-accent)] h-11 px-5 flex items-center gap-1.5 shrink-0 backdrop-blur-sm disabled:opacity-50">
              <Download size={18} />{saving ? "保存中…" : "保存图片"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Small “tap to enlarge” badge overlaid on a photo. */
function ZoomBadge() {
  return (
    <span aria-hidden className="absolute bottom-2 right-2 z-10 w-8 h-8 rounded-full bg-black/45 text-white flex items-center justify-center pointer-events-none backdrop-blur-sm">
      <ZoomIn size={16} />
    </span>
  );
}

/* ---------------- custom video player （手账风播放器） ---------------- */

function formatVideoTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "--:--";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/**
 * Scrapbook-styled video player used everywhere a video plays
 * （朋友圈 / 聊天 / 档案 / 全屏预览 / 发送预览）, replacing the native
 * controls. The inline frame follows the video's own aspect ratio
 * (capped by maxWidth/maxHeight), so there are never black bars;
 * the video fills the frame edge to edge. On the fullscreen stage
 * the video keeps its original ratio and grows to the largest size
 * that fits the window whole — never cropped.
 *
 * Controls (centre play/pause button + bottom bar) show on hover or
 * touch and fade out when the pointer leaves or sits idle a few
 * seconds while playing; paused or ended keeps them up. Inline,
 * there is no backing card — just the round buttons and, under the
 * time readout, a short capsule progress bar whose colour fill is
 * the progress (no knob; still click/drag to seek). On stage the
 * progress bar stretches long above its own button row. Tapping
 * anywhere on the video toggles playback (a touch tap that first
 * wakes hidden controls only wakes them); fullscreen opens the
 * photo-preview stage, where photos and videos flip left/right.
 */
function VideoPlayer({ src, poster, label, saveName, toast, variant = "card",
  maxWidth = 340, maxHeight = 480, widthCap = "100%", autoPlay = false,
  showDownload = true, onFullscreen, onSwipe, anchor, frameClassName = "",
  className = "", controlsRef, onControlsVisibleChange }: {
  src: string; poster?: string | null; label: string; saveName?: string;
  toast: (msg: string) => void;
  variant?: "card" | "stage";
  maxWidth?: number; maxHeight?: number;
  /** CSS length capping the frame width (e.g. "68vw"). */
  widthCap?: string;
  autoPlay?: boolean; showDownload?: boolean;
  onFullscreen?: () => void;
  /** Stage only: horizontal swipe flips the gallery. */
  onSwipe?: (dir: 1 | -1) => void;
  anchor?: string; frameClassName?: string; className?: string;
  /** Stage only: lets the lightbox poke/hide controls from its own
      chrome areas and mirror visibility onto caption/arrows. */
  controlsRef?: { current: { poke: () => void; hide: () => void } | null };
  onControlsVisibleChange?: (visible: boolean) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ended, setEnded] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const controlsVisibleRef = useRef(true);
  const idleTimer = useRef<number | null>(null);
  const lastPointerTypeRef = useRef<string>("mouse");
  const scrubRef = useRef(false);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);

  // The poster usually shares the video's ratio and loads first, so
  // the frame settles at the right shape before metadata arrives.
  useEffect(() => {
    if (!poster) return;
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setRatio((prev) => prev ?? img.naturalWidth / img.naturalHeight);
      }
    };
    img.src = poster;
  }, [poster]);

  useEffect(() => {
    if (!autoPlay) return;
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => {
      // Unmuted autoplay refused: start muted, the sound toggle
      // in the bar turns it back on.
      v.muted = true;
      setMuted(true);
      v.play().catch(() => undefined);
    });
  }, [autoPlay, src]);

  /* --- control visibility: hover/touch shows, leave/idle hides --- */
  const setControls = useCallback((visible: boolean) => {
    if (controlsVisibleRef.current === visible) return;
    controlsVisibleRef.current = visible;
    setControlsVisible(visible);
    onControlsVisibleChange?.(visible);
  }, [onControlsVisibleChange]);

  const clearIdle = useCallback(() => {
    if (idleTimer.current) {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = null;
    }
  }, []);

  const scheduleIdleHide = useCallback(() => {
    clearIdle();
    idleTimer.current = window.setTimeout(() => {
      const v = videoRef.current;
      if (!v || v.paused || v.ended) return; // paused keeps controls up
      if (scrubRef.current) { scheduleIdleHide(); return; }
      // Keyboard focus inside the controls keeps them up; a mouse
      // click's leftover focus does not.
      const active = document.activeElement;
      if (active instanceof HTMLElement && rootRef.current?.contains(active)
        && active.matches(":focus-visible")) {
        scheduleIdleHide();
        return;
      }
      setControls(false);
    }, 2600);
  }, [clearIdle, setControls]);

  /** Show controls now and restart the idle countdown. */
  const pokeControls = useCallback(() => {
    setControls(true);
    scheduleIdleHide();
  }, [scheduleIdleHide, setControls]);

  /** Pointer left: hide at once, unless paused/ended. */
  const hideControls = useCallback(() => {
    const v = videoRef.current;
    if (v && !v.paused && !v.ended && !scrubRef.current) {
      clearIdle();
      setControls(false);
    }
  }, [clearIdle, setControls]);

  useEffect(() => {
    if (controlsRef) {
      controlsRef.current = { poke: pokeControls, hide: hideControls };
    }
  }, [controlsRef, pokeControls, hideControls]);

  useEffect(() => () => clearIdle(), [clearIdle]);

  const toggle = useCallback(() => {
    const v = videoRef.current;
    if (!v || failed) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      v.play().catch(() => undefined);
    } else {
      v.pause();
    }
  }, [failed]);

  const seekToRatio = (clientX: number) => {
    const bar = barRef.current;
    const v = videoRef.current;
    if (!bar || !v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    v.currentTime = r * v.duration;
    setCurrent(v.currentTime);
    if (r < 1) setEnded(false);
  };
  const onProgressPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    scrubRef.current = true;
    pokeControls();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    seekToRatio(e.clientX);
  };
  const onProgressPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubRef.current) { pokeControls(); seekToRatio(e.clientX); }
  };
  const onProgressPointerUp = () => {
    scrubRef.current = false;
    scheduleIdleHide();
  };
  const onProgressKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    if (e.key === "ArrowRight") { e.preventDefault(); v.currentTime = Math.min(v.duration, v.currentTime + 5); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); v.currentTime = Math.max(0, v.currentTime - 5); }
    else if (e.key === "Home") { e.preventDefault(); v.currentTime = 0; }
    else if (e.key === "End") { e.preventDefault(); v.currentTime = v.duration; }
    else return;
    setCurrent(v.currentTime);
  };

  const download = async () => {
    if (saving) return;
    setSaving(true);
    await saveMediaToDevice(src, saveName ?? "视频", "video", toast);
    setSaving(false);
  };

  const pct = duration > 0 ? Math.max(0, Math.min(100, (current / duration) * 100)) : 0;
  const stage = variant === "stage";
  const frameRatio = ratio ?? 0.75;
  const smallBtn = `btn-hand !border-[color-mix(in_srgb,var(--text)_50%,transparent)] bg-[var(--surface)]/90 text-[var(--text)] ${stage ? "w-10 h-10" : "w-8 h-8"} flex items-center justify-center shrink-0 disabled:opacity-45`;
  const centerVisible = controlsVisible || !playing || ended;
  const controlsFade = `transition-opacity duration-200 ${controlsVisible ? "opacity-100" : "pointer-events-none opacity-0"}`;
  const timeText = `${formatVideoTime(current)} / ${duration > 0 ? formatVideoTime(duration) : "--:--"}`;

  const progressBar = (barClassName: string) => (
    <div ref={barRef} role="slider" tabIndex={0} aria-label="视频进度"
      aria-valuemin={0} aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(current)}
      aria-valuetext={timeText}
      className={`flex cursor-pointer touch-none items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${barClassName}`}
      onPointerDown={onProgressPointerDown}
      onPointerMove={onProgressPointerMove}
      onPointerUp={onProgressPointerUp}
      onPointerCancel={onProgressPointerUp}
      onKeyDown={onProgressKey}>
      {/* Capsule track, colour fill only — no knob. */}
      <div className={`relative w-full overflow-hidden rounded-full bg-white/35 shadow-[0_1px_4px_rgba(0,0,0,0.45)] ${stage ? "h-2" : "h-1.5"}`}>
        <div className="absolute bottom-0 left-0 top-0 rounded-full bg-[var(--accent)]"
          style={{ width: `${pct}%` }} />
      </div>
    </div>
  );

  const muteButton = (
    <button type="button" data-sfx="none" disabled={failed}
      aria-label={muted ? "打开声音" : "关闭声音"}
      onClick={() => {
        const v = videoRef.current;
        if (v) { v.muted = !v.muted; setMuted(v.muted); }
        pokeControls();
      }}
      className={smallBtn}>
      {muted ? <VolumeX size={stage ? 18 : 16} /> : <Volume2 size={stage ? 18 : 16} />}
    </button>
  );
  const downloadButton = showDownload ? (
    <button type="button" data-sfx="none" disabled={saving}
      aria-label="下载视频"
      onClick={() => { pokeControls(); void download(); }}
      className={smallBtn}>
      <Download size={stage ? 18 : 16} className={saving ? "wiggle" : undefined} />
    </button>
  ) : null;

  return (
    <div ref={rootRef} data-lightbox-anchor={anchor}
      className={`group select-none overflow-hidden bg-black ${stage ? `absolute inset-0 ${controlsVisible ? "" : "cursor-none"}` : "relative max-w-full cursor-pointer"} ${frameClassName} ${className}`}
      style={stage ? undefined : {
        aspectRatio: `${frameRatio}`,
        width: `min(${widthCap}, ${maxWidth}px, ${Math.round(maxHeight * frameRatio)}px)`,
      }}
      onMouseEnter={pokeControls}
      onMouseMove={pokeControls}
      onMouseLeave={hideControls}
      onFocus={pokeControls}
      onClick={() => {
        if (suppressClickRef.current) { suppressClickRef.current = false; return; }
        // A touch tap on a playing video whose controls have faded
        // only wakes the controls; the next tap toggles playback.
        if (lastPointerTypeRef.current !== "mouse" && playing && !controlsVisibleRef.current) {
          pokeControls();
          return;
        }
        toggle();
      }}
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType;
        if (stage && onSwipe) swipeRef.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={stage && onSwipe ? (e) => {
        const start = swipeRef.current;
        swipeRef.current = null;
        if (!start) return;
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          suppressClickRef.current = true;
          onSwipe(dx < 0 ? 1 : -1);
        }
      } : undefined}>
      <video ref={videoRef} src={src} poster={poster ?? undefined}
        playsInline preload="metadata" aria-label={label}
        className={stage
          ? "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 object-contain"
          : "h-full w-full object-cover"}
        style={stage ? {
          // Largest box of the video's own ratio that fits the
          // window whole: original proportion, maximized, uncropped.
          width: `min(100%, calc(100dvh * ${frameRatio}))`,
          height: `min(100%, calc(100vw / ${frameRatio}))`,
        } : undefined}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v.videoWidth > 0 && v.videoHeight > 0) {
            setRatio(v.videoWidth / v.videoHeight);
          }
          if (Number.isFinite(v.duration)) setDuration(v.duration);
        }}
        onDurationChange={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onTimeUpdate={(e) => { if (!scrubRef.current) setCurrent(e.currentTarget.currentTime); }}
        onPlay={() => { setPlaying(true); setEnded(false); pokeControls(); }}
        onPause={() => { setPlaying(false); clearIdle(); setControls(true); }}
        onEnded={() => {
          setPlaying(false); setEnded(true); setWaiting(false);
          clearIdle(); setControls(true);
        }}
        onWaiting={() => setWaiting(true)}
        onPlaying={() => setWaiting(false)}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        onError={() => { setFailed(true); setPlaying(false); setWaiting(false); }} />

      {waiting && !failed && (
        <span role="status" aria-label="视频加载中"
          className="absolute left-2 top-2 z-20 sticker bg-black/55 text-white font-hand">
          加载中…
        </span>
      )}

      {failed ? (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 bg-black/65 px-4 text-center text-white">
          <Clapperboard size={30} className="text-white/70" />
          <p className="font-hand text-lg">这段视频暂时打不开</p>
          <p className="text-xs text-white/70">可能是网络小状况，稍后再点开看看。</p>
        </div>
      ) : (
        <button type="button" data-sfx="none"
          aria-label={ended ? "重新播放视频" : playing ? "暂停视频" : "播放视频"}
          onClick={(e) => { e.stopPropagation(); toggle(); }}
          className={`btn-hand absolute left-1/2 top-1/2 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full !border-[var(--surface)] bg-[var(--accent)] text-[var(--on-accent)] shadow-[0_10px_28px_-8px_rgba(0,0,0,0.65)] transition-[opacity,scale] duration-200 ${stage ? "h-20 w-20" : "h-16 w-16"} ${centerVisible
            ? "opacity-100"
            : "pointer-events-none opacity-0"}`}>
          {ended
            ? <RotateCcw size={stage ? 34 : 28} />
            : playing
              ? <Pause size={stage ? 38 : 30} fill="currentColor" />
              : <Play size={stage ? 38 : 30} fill="currentColor" className="ml-1" />}
        </button>
      )}

      {stage ? (
        /* Fullscreen: long progress bar on its own row, buttons and
           time below it — no backing card, fades with the chrome. */
        <div className={`absolute inset-x-3 bottom-3 z-20 mx-auto max-w-3xl pb-safe ${controlsFade}`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}>
          {progressBar("h-7 w-full px-0.5")}
          <div className="mt-1 flex items-center gap-2">
            <button type="button" data-sfx="none" disabled={failed}
              aria-label={ended ? "重新播放视频" : playing ? "暂停视频" : "播放视频"}
              onClick={() => { pokeControls(); toggle(); }}
              className={smallBtn}>
              {ended
                ? <RotateCcw size={18} />
                : playing
                  ? <Pause size={18} fill="currentColor" />
                  : <Play size={18} fill="currentColor" className="ml-0.5" />}
            </button>
            <span className="whitespace-nowrap text-sm font-semibold tabular-nums tracking-wide text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.85)]">
              {timeText}
            </span>
            <span className="flex-1" />
            {muteButton}
            {downloadButton}
          </div>
        </div>
      ) : (
        /* Inline: no background/border card — just the buttons and,
           under the time readout, a short capsule progress bar. */
        <div className={`absolute inset-x-2.5 bottom-2 z-20 flex items-end justify-between gap-2 ${controlsFade}`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}>
          <div className="flex flex-col gap-0.5 pb-0.5">
            <span className="whitespace-nowrap text-xs font-semibold tabular-nums tracking-wide text-white [text-shadow:0_1px_6px_rgba(0,0,0,0.85)]">
              {timeText}
            </span>
            {progressBar("h-4 w-[92px]")}
          </div>
          <div className="flex items-center gap-1.5">
            {muteButton}
            {downloadButton}
            {onFullscreen && (
              <button type="button" data-sfx="none"
                aria-label="全屏播放视频"
                onClick={() => {
                  videoRef.current?.pause();
                  onFullscreen();
                }}
                className={smallBtn}>
                <Maximize size={16} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- moment card ---------------- */

// Memoized: the feed holds up to 80 cards, and local App state
// (toast, tab-bar auto-hide, scroll flags) must not re-render all
// of them on every tap or scroll-direction change. Callers keep
// onProfile/toast/gallery identities stable for this to bite.
const MomentCard = memo(function MomentCard({ moment, friend, onProfile, nickname, gallery, focusNonce, highlightNonce, onFocusConsumed, onHighlightConsumed, toast }: {
  moment: Moment; friend: Friend | undefined; onProfile: (id: number) => void; nickname: string;
  gallery?: LightboxItem[];
  /** Bump to scroll to this moment, open its comments and mark replies read. */
  focusNonce?: number;
  /** Bump to scroll to this moment and flash it (a just-revealed new moment). */
  highlightNonce?: number;
  /** Called once the locate has run, so the parent clears the state
      and re-entering the feed never re-scrolls to this moment. */
  onFocusConsumed?: () => void;
  onHighlightConsumed?: () => void;
  toast: (msg: string) => void;
}) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  const [commentText, setCommentText] = useState("");
  const [showComments, setShowComments] = useState(moment.comments.length > 0);
  const [justSent, setJustSent] = useState<string | null>(null);
  const articleRef = useRef<HTMLElement>(null);
  const markRead = useMutation({
    mutationFn: () => api.markCommentRepliesRead({ momentId: moment.id }),
    // Optimistic: badges clear the instant replies are seen; the
    // server write syncs behind it. No full home refetch — the
    // local patch is exactly what the server would return.
    onMutate: () => {
      const cleared = moment.unreadReplies;
      if (cleared > 0) {
        queryClient.setQueryData<Home>(["home"], (prev) => prev && ({
          ...prev,
          unreadCommentReplies: Math.max(0, prev.unreadCommentReplies - cleared),
          moments: prev.moments.map((m) => m.id === moment.id
            ? {
              ...m, unreadReplies: 0,
              comments: m.comments.map((c) => ({ ...c, isRead: true })),
            }
            : m),
        }));
      }
    },
    onError: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
  });
  const viewReplies = () => {
    setShowComments(true);
    if (moment.unreadReplies > 0) markRead.mutate();
  };
  useEffect(() => {
    if (moment.unreadReplies === 0 || !showComments) return;
    const el = articleRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        markRead.mutate();
        observer.disconnect();
      }
    }, { threshold: 0.35 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [moment.unreadReplies, showComments]); // eslint-disable-line react-hooks/exhaustive-deps
  // Locate effects are one-shot: they consume the parent's state as
  // soon as they run. Without that, the nonce survived in the parent
  // and every remount (each entry into 朋友圈） re-scrolled to the
  // same moment — the "always jumps to 唐一宁" bug.
  useEffect(() => {
    if (!focusNonce) return;
    viewReplies();
    articleRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    const el = articleRef.current;
    if (el) {
      el.classList.add("lightbox-locate-flash");
      window.setTimeout(() => el.classList.remove("lightbox-locate-flash"), 1700);
    }
    onFocusConsumed?.();
  }, [focusNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!highlightNonce) return;
    articleRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    const el = articleRef.current;
    if (el) {
      el.classList.add("lightbox-locate-flash");
      window.setTimeout(() => el.classList.remove("lightbox-locate-flash"), 1700);
    }
    onHighlightConsumed?.();
  }, [highlightNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  // Like toggles optimistically in the home cache — heart and count
  // flip on the tap itself, the server confirms behind it, and the
  // response reconciles the exact count. No full home refetch per
  // tap (that round trip was the ~1s button lag). A sequence guard
  // keeps a rapid double-tap's earlier response from flipping the
  // heart back over the newer optimistic state.
  const likeSeqRef = useRef(0);
  const like = useMutation({
    mutationFn: () => api.toggleLike({ momentId: moment.id }),
    onMutate: () => {
      const seq = ++likeSeqRef.current;
      const prev = queryClient.getQueryData<Home>(["home"]);
      if (prev) {
        queryClient.setQueryData<Home>(["home"], {
          ...prev,
          moments: prev.moments.map((m) => m.id === moment.id
            ? {
              ...m,
              userLiked: !m.userLiked,
              likeCount: Math.max(0, m.likeCount + (m.userLiked ? -1 : 1)),
            }
            : m),
        });
      }
      return { prev, seq };
    },
    onSuccess: (r, _vars, ctx) => {
      if (!ctx || ctx.seq !== likeSeqRef.current) return;
      queryClient.setQueryData<Home>(["home"], (prev) => prev && ({
        ...prev,
        moments: prev.moments.map((m) => m.id === moment.id
          ? { ...m, userLiked: r.userLiked, likeCount: r.likeCount }
          : m),
      }));
    },
    onError: (_e, _vars, ctx) => {
      if (ctx?.prev && ctx.seq === likeSeqRef.current) {
        queryClient.setQueryData<Home>(["home"], ctx.prev);
      }
      toast("点赞没成功，再试一次");
    },
  });
  const comment = useMutation({
    // The comment posts immediately; any reply comes later, async.
    mutationFn: (text: string) => api.commentMoment({ momentId: moment.id, text }),
    onMutate: (text) => {
      playSound("comment");
      // Bubble appears and the input clears on the tap; the home
      // refetch that brings the persisted comment runs behind it.
      setJustSent(text); setShowComments(true); setCommentText("");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["home"] })
        .then(() => setJustSent(null));
    },
    onError: (_e, text) => {
      setJustSent(null); setCommentText(text);
      toast("评论没发出去，内容还在输入框里");
    },
  });
  if (!friend) return null;
  const tilt = moment.id % 2 === 0 ? "-rotate-[0.4deg]" : "rotate-[0.4deg]";
  return (
    <article ref={articleRef} id={`moment-card-${moment.id}`} className={`paper-card relative p-4 pt-5 ${tilt}`}>
      <Washi seed={moment.id} className="-top-2.5 left-8" rotate={-5} />
      <div className="flex items-center gap-3">
        <button type="button" aria-label={`查看${friend.name}的主页`} onClick={() => onProfile(friend.id)} className="rounded-full">
          <Avatar friend={friend} size={46} />
        </button>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => onProfile(friend.id)} className="font-hand text-lg leading-tight text-left">
            {friend.name}
          </button>
          <div className="text-xs text-[var(--dim)] flex items-center gap-2 flex-wrap">
            <span>{dayLabel(moment.createdAt)}</span>
            {moment.location && (
              <span className="inline-flex items-center gap-0.5"><MapPin size={11} />{moment.location}</span>
            )}
            <span>{friend.city} · {friend.occupation}</span>
            <LanguageSticker language={friend.language} />
          </div>
        </div>
        <span className="font-latin text-lg text-[var(--dim)] rotate-3 select-none">
          {new Date(moment.createdAt).getMonth() + 1}/{new Date(moment.createdAt).getDate()}
        </span>
      </div>

      <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-wrap break-words">{moment.text}</p>
      <TranslationToggle translation={moment.translationZh} />

      {moment.videoUrl ? (
        <figure className="polaroid mt-3 mx-auto w-fit max-w-full -rotate-1 relative">
          <Washi seed={moment.id + 7} className="-bottom-2 left-5 z-10" rotate={3} />
          <VideoPlayer src={moment.videoUrl} poster={moment.videoPosterUrl}
            label={`${friend.name}分享的视频`}
            saveName={photoSaveBase(friend.name, moment.createdAt)}
            maxWidth={324} maxHeight={480} widthCap="calc(100vw - 88px)"
            anchor={`moment-${moment.id}`} frameClassName="rounded-[2px]"
            toast={toast}
            onFullscreen={() => {
              const items = gallery?.length ? gallery : [{
                id: moment.id, src: moment.videoUrl!, kind: "video" as const,
                poster: moment.videoPosterUrl,
                alt: `${friend.name}分享的视频`,
                caption: `${friend.name} · ${moment.location || friend.city}`,
                anchor: `moment-${moment.id}`,
                saveName: photoSaveBase(friend.name, moment.createdAt),
              }];
              lightbox.open(items, Math.max(0, items.findIndex((i) => i.id === moment.id)));
            }} />
          <figcaption className="font-hand text-center text-sm text-[#7a6a52] mt-1.5 h-5 truncate px-2">
            {moment.location || friend.city} · {timeAgo(moment.createdAt)}
          </figcaption>
        </figure>
      ) : moment.photoUrl ? (
        <figure className="polaroid mt-3 mx-auto max-w-[420px] -rotate-1 relative">
          {/* Tape on the polaroid's white bottom border, off the photo. */}
          <Washi seed={moment.id + 7} className="-bottom-2 left-5 z-10" rotate={3} />
          <button type="button" aria-label={`查看${friend.name}分享的照片大图`}
            data-lightbox-anchor={`moment-${moment.id}`}
            onClick={() => {
              const items = gallery?.length ? gallery : [{
                id: moment.id, src: moment.photoUrl!, alt: `${friend.name}分享的照片`,
                caption: `${friend.name} · ${moment.location || friend.city}`,
                anchor: `moment-${moment.id}`,
                saveName: photoSaveBase(friend.name, moment.createdAt),
              }];
              lightbox.open(items, Math.max(0, items.findIndex((i) => i.id === moment.id)));
            }}
            className="relative block w-full cursor-zoom-in">
            <img src={moment.photoUrl} alt={`${friend.name}分享的照片`} className="w-full aspect-[4/3] object-cover rounded-[2px]" loading="lazy" />
            <ZoomBadge />
          </button>
          <figcaption className="font-hand text-center text-sm text-[#7a6a52] mt-1.5 h-5 truncate px-2">
            {moment.location || friend.city} · {timeAgo(moment.createdAt)}
          </figcaption>
        </figure>
      ) : moment.photoPending ? (
        <div className="mt-3 mx-auto max-w-[420px] aspect-[4/3] rounded-lg border-2 border-dashed border-[var(--border)] bg-[var(--surface2)] flex flex-col items-center justify-center gap-2 text-[var(--dim)]">
          <Camera size={26} className="wiggle" />
          <span className="text-sm font-hand">照片冲洗中，稍等一下…</span>
        </div>
      ) : null}

      <div className="stitch mt-4 pt-3 flex items-center gap-2">
        <button type="button" aria-label={moment.userLiked ? "取消点赞" : "点赞"}
          onClick={() => like.mutate()}
          className={`btn-hand inline-flex items-center gap-1.5 px-3.5 py-1 text-sm ${moment.userLiked ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)]"}`}>
          <Heart size={15} fill={moment.userLiked ? "currentColor" : "none"} />
          {moment.likeCount > 0 ? moment.likeCount : "赞"}
        </button>
        <button type="button" aria-label={moment.unreadReplies > 0 ? `评论，有${moment.unreadReplies}条新回复` : "评论"}
          onClick={() => {
            if (moment.unreadReplies > 0) viewReplies();
            else setShowComments((v) => !v);
          }}
          className="btn-hand relative inline-flex items-center gap-1.5 px-3.5 py-1 text-sm bg-[var(--surface2)]">
          <MessageCircle size={15} />
          {moment.comments.length > 0 ? moment.comments.length : "评论"}
          {moment.unreadReplies > 0 && (
            <span className="absolute -top-2 -right-2 min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold shadow">
              {moment.unreadReplies}
            </span>
          )}
        </button>
      </div>

      {showComments && (
        <div className="mt-3 space-y-2">
          {moment.comments.map((c) => (
            <div key={c.id} className="text-sm leading-relaxed">
              <div className="flex gap-2 items-baseline">
                <span className="font-hand shrink-0" style={{ color: c.author === "user" ? "var(--sky)" : "var(--accent-deep)" }}>
                  {c.author === "user" ? nickname : friend.name}：
                </span>
                <span className="min-w-0 break-words">{c.text}</span>
                {c.author === "character" && !c.isRead && (
                  <span className="sticker shrink-0 bg-[var(--stamp)] text-white font-hand !py-0">新回复</span>
                )}
              </div>
              <TranslationToggle translation={c.translationZh} className="pl-2" />
            </div>
          ))}
          {justSent && !moment.comments.some((c) => c.author === "user" && c.text === justSent) && (
            <div className="flex gap-2 text-sm leading-relaxed">
              <span className="font-hand shrink-0" style={{ color: "var(--sky)" }}>{nickname}：</span>
              <span className="min-w-0">{justSent}</span>
            </div>
          )}
          <form noValidate className="flex gap-2 pt-1" onSubmit={(e) => {
            e.preventDefault();
            if (!commentText.trim()) { toast("先写点什么再发吧"); return; }
            comment.mutate(commentText.trim());
          }}>
            <input {...FIELDS.commentMoment.text} aria-label={`评论${friend.name}的动态`}
              value={commentText} onChange={(e) => setCommentText(e.target.value)}
              onPaste={(e) => {
                // Comments are text-only; say so instead of letting
                // a pasted photo vanish silently.
                if (!pastedFiles(e, ["image", "video"]).length) return;
                e.preventDefault();
                toast("评论里还不能发图片，去聊天里发给TA吧");
              }}
              placeholder={`跟${friend.name}说点什么…`}
              className="flex-1 min-w-0 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-1.5 text-sm outline-none focus:border-[var(--accent)]" />
            <button type="submit" aria-label="发送评论" data-sfx="none"
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-4 py-1 text-sm inline-flex items-center gap-1">
              <Send size={14} />发送
            </button>
          </form>
        </div>
      )}
    </article>
  );
});

/* ---------------- moments masonry feed ---------------- */

/** Rough card height at desktop column width (~360px), used only to
    balance the two columns before real heights are measured. */
function estimateMomentHeight(m: Moment): number {
  const lines = m.text.split("\n").reduce(
    (sum, p) => sum + Math.max(1, Math.ceil(p.length / 21)), 0);
  let h = 150 + lines * 24; // header + text + like/comment row
  if (m.videoUrl) h += 540;
  else if (m.photoUrl) h += 312;
  else if (m.photoPending) h += 258;
  if (m.comments.length > 0) {
    h += 56 + m.comments.reduce(
      (s, c) => s + Math.max(1, Math.ceil((c.text.length + 6) / 20)) * 23, 0);
  }
  return h;
}

/**
 * Waterfall feed: on desktop the cards stack in two columns, each card
 * directly under the previous one in its column — no row alignment, so
 * a short card never leaves a tall blank beneath it. Cards are dealt
 * to the currently shorter column in feed order, keeping the reading
 * order roughly newest-first from the top.
 *
 * Column assignment is stable: once a card lands in a column it never
 * switches sides. A newly revealed moment joins the shorter column at
 * its feed position (the top), so only that column shifts down and
 * the rest of the page stays put instead of reshuffling.
 * Below the lg breakpoint it is a single column in feed order.
 */
function MomentsMasonry({ moments, renderCard }: {
  moments: Moment[]; renderCard: (m: Moment) => ReactNode;
}) {
  const [twoCol, setTwoCol] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = (e: MediaQueryListEvent) => setTwoCol(e.matches);
    setTwoCol(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const columnOfRef = useRef(new Map<number, number>());
  const measuredRef = useRef(new Map<number, number>());
  const observersRef = useRef(new Map<number, ResizeObserver>());
  const refCallbacksRef = useRef(new Map<number, (el: HTMLDivElement | null) => void>());
  // Stable per-card ref callbacks that keep measured heights current
  // (comment sections expanding, photos landing) for balancing the
  // next new card. Measuring never moves existing cards.
  const measureRef = (id: number) => {
    let cb = refCallbacksRef.current.get(id);
    if (!cb) {
      cb = (el) => {
        observersRef.current.get(id)?.disconnect();
        observersRef.current.delete(id);
        if (!el || typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(() => measuredRef.current.set(id, el.offsetHeight));
        ro.observe(el);
        observersRef.current.set(id, ro);
      };
      refCallbacksRef.current.set(id, cb);
    }
    return cb;
  };

  const columns = useMemo(() => {
    const col0: Moment[] = [];
    const col1: Moment[] = [];
    const totals: [number, number] = [0, 0];
    const feedIndex = new Map(moments.map((m, i) => [m.id, i]));
    const heightOf = (m: Moment) => measuredRef.current.get(m.id) ?? estimateMomentHeight(m);
    // Cards already placed keep their column; tally current heights.
    for (const m of moments) {
      const col = columnOfRef.current.get(m.id);
      if (col === undefined) continue;
      (col === 0 ? col0 : col1).push(m);
      totals[col === 0 ? 0 : 1] += heightOf(m) + 24;
    }
    // New cards, in feed order, join the shorter column at their
    // feed position within it.
    for (const m of moments) {
      if (columnOfRef.current.has(m.id)) continue;
      const col = totals[0] <= totals[1] ? 0 : 1;
      columnOfRef.current.set(m.id, col);
      const list = col === 0 ? col0 : col1;
      const myIndex = feedIndex.get(m.id) ?? 0;
      const pos = list.findIndex((x) => (feedIndex.get(x.id) ?? 0) > myIndex);
      if (pos === -1) list.push(m); else list.splice(pos, 0, m);
      totals[col] += heightOf(m) + 24;
    }
    return [col0, col1];
  }, [moments]);

  if (!twoCol) {
    return (
      <div className="flex flex-col gap-6 mt-5">
        {moments.map((m) => (
          <div key={m.id} ref={measureRef(m.id)} className="min-w-0">{renderCard(m)}</div>
        ))}
      </div>
    );
  }
  return (
    <div className="flex gap-6 mt-5 items-start">
      {columns.map((col, i) => (
        <div key={i} className="flex-1 min-w-0 flex flex-col gap-6">
          {col.map((m) => (
            <div key={m.id} ref={measureRef(m.id)} className="min-w-0">{renderCard(m)}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ---------------- applications strip ---------------- */

function ApplicationsStrip({ applications, onChat }: { applications: Application[]; onChat: (id: number) => void }) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  // Folded by default to the 3 most recent slips, so a long list of
  // accepted applications never buries the friends below. The state
  // lives here, so new applications arriving mid-visit keep whatever
  // the user chose (folded stays folded, expanded stays expanded).
  const [expanded, setExpanded] = useState(false);
  const retry = useMutation({
    mutationFn: (applicationId: number) => api.retryApplication({ applicationId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
  });
  const recent = applications.filter((a) =>
    a.status === "pending" || a.status === "failed" ||
    (a.resolvedAt && Date.now() - new Date(a.resolvedAt).getTime() < 24 * 3600_000));
  if (recent.length === 0) return null;
  const visible = recent.slice(0, 3);
  const hidden = recent.slice(3);
  const renderSlip = (a: Application) => (
          <li key={a.id} className="flex items-center gap-3">
            {a.photoUrl
              ? (
                <button type="button" aria-label={`查看${a.name}的照片大图`} className="shrink-0 cursor-zoom-in rounded-full"
                  data-lightbox-anchor={`application-${a.id}`}
                  onClick={() => lightbox.open(
                    [{ id: a.id, src: a.photoUrl!, alt: `${a.name}的照片`, caption: `${a.name} · ${a.city}`, anchor: `application-${a.id}`, saveName: photoSaveBase(a.name) }], 0)}>
                  <img src={a.photoUrl} alt={`${a.name}的照片`} className="w-11 h-11 rounded-full object-cover border-2 border-[var(--surface)] shadow" />
                </button>
              )
              : <div className="w-11 h-11 rounded-full flex items-center justify-center font-hand text-[#5b4632]" style={{ background: AVATAR_BG[a.id % AVATAR_BG.length] }}>{a.name.slice(0, 1)}</div>}
            <div className="flex-1 min-w-0">
              <div className="font-hand">{a.name} <span className="text-xs text-[var(--dim)] font-sans">{a.city}</span></div>
              <div className="text-xs text-[var(--dim)]">
                {a.kind === "readd" ? (
                  <>
                    {a.status === "pending" && "重新添加申请已送达，待对方考虑…"}
                    {a.status === "accepted" && "对方通过了你的重新添加申请，可以聊天了"}
                    {a.status === "rejected" && "对方没有通过这次申请，过段时间再试试吧"}
                    {a.status === "failed" && "申请送达时出了点小状况"}
                    {a.message && <span className="block mt-0.5">你的留言：「{a.message}」</span>}
                  </>
                ) : (
                  <>
                    {a.status === "pending" && "已申请好友，待对方通过…"}
                    {a.status === "accepted" && "对方通过了你的好友申请，去打个招呼吧"}
                    {a.status === "rejected" && "对方婉拒了这次申请，缘分未到，看看其他人吧"}
                    {a.status === "failed" && "申请送达时出了点小状况"}
                  </>
                )}
              </div>
            </div>
            {a.status === "pending" && <span className="stamp text-xs shrink-0">待通过</span>}
            {a.status === "accepted" && (
              <button type="button" onClick={() => a.characterId && onChat(a.characterId)}
                className="btn-hand bg-[var(--matcha)] text-white px-3.5 py-1 text-sm shrink-0">去聊天</button>
            )}
            {a.status === "rejected" && <span className="stamp text-xs shrink-0">未通过</span>}
            {a.status === "failed" && (
              <button type="button" onClick={() => retry.mutate(a.id)} disabled={retry.isPending}
                className="btn-hand bg-[var(--mustard)] text-[#4a3808] px-3.5 py-1 text-sm shrink-0 inline-flex items-center gap-1">
                <RotateCcw size={13} />重试
              </button>
            )}
          </li>
  );
  return (
    <section aria-label="好友申请" className="paper-card relative p-4 pt-5">
      <Washi seed={3} className="-top-2.5 left-10" rotate={-3} />
      <h2 className="font-hand text-lg flex items-center gap-2">
        <Stamp size={18} className="text-[var(--stamp)]" />好友申请小纸条
        {recent.length > 3 && (
          <span className="sticker bg-[var(--surface2)] text-[var(--dim)] font-sans">共 {recent.length} 条</span>
        )}
      </h2>
      <ul className="mt-3 space-y-3">
        {visible.map(renderSlip)}
      </ul>
      {hidden.length > 0 && (
        <>
          <div aria-hidden={!expanded} inert={!expanded}
            className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out ${expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}>
            <div className="overflow-hidden min-h-0">
              <ul className="mt-3 space-y-3">
                {hidden.map(renderSlip)}
              </ul>
            </div>
          </div>
          <button type="button" aria-expanded={expanded}
            aria-label={expanded ? "收起好友申请，只看最近3条" : `展开全部${recent.length}条好友申请`}
            onClick={() => setExpanded((v) => !v)}
            className="btn-hand w-full mt-3.5 bg-[var(--surface2)] py-1.5 text-sm inline-flex items-center justify-center gap-1.5">
            {expanded ? "收起，只看最近 3 条" : `展开全部 ${recent.length} 条`}
            <ChevronDown size={16} className={`transition-transform duration-300 ${expanded ? "rotate-180" : ""}`} />
          </button>
        </>
      )}
    </section>
  );
}

/* ---------------- add-friend deck ---------------- */

/* ---------------- create / edit a friend （创造好友 / 修改档案） ----------------
   Owner-only archive editor: blank for 创造好友， prefilled with an
   existing friend's full dossier for 修改档案. Every field is
   hand-fillable, images uploadable/replaceable, and an AI
   assistant fills/revises the draft in stages from a description
   (reference photos included), live into the form. Saving an edit
   writes back to the same friend — chat history, moments and
   memories survive unless explicitly changed here. */

type DraftState = {
  name: string; age: string; gender: "女" | "男"; city: string;
  country: string; occupation: string; signature: string; intro: string;
  tagsText: string; appearance: string; personalitySeed: string;
  background: string; personalityDetail: string; habits: string;
  likes: string; dislikes: string; speakingStyle: string;
  chatStyleMode: "" | "burst" | "balanced" | "longform" | "terse";
  chatStyleDescription: string; catchphrase: string;
  voiceDescription: string; currentState: string; recentPlan: string;
  rhythm: string; postStyle: string; worry: string;
  nativeLanguage: string;
  chineseLevel: "" | "native" | "fluent" | "halting" | "native_first";
  languageBackground: string;
  introTranslationZh: string; signatureTranslationZh: string;
  relationshipToUser: string;
};
const EMPTY_DRAFT: DraftState = {
  name: "", age: "", gender: "女", city: "", country: "中国",
  occupation: "", signature: "", intro: "", tagsText: "",
  appearance: "", personalitySeed: "", background: "",
  personalityDetail: "", habits: "", likes: "", dislikes: "",
  speakingStyle: "", chatStyleMode: "", chatStyleDescription: "",
  catchphrase: "", voiceDescription: "", currentState: "",
  recentPlan: "", rhythm: "", postStyle: "", worry: "",
  nativeLanguage: "", chineseLevel: "", languageBackground: "",
  introTranslationZh: "", signatureTranslationZh: "",
  relationshipToUser: "",
};

function DraftField({ label, value, onChange, placeholder, flash, type = "text" }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; flash?: boolean; type?: string;
}) {
  return (
    <label className="block min-w-0">
      <span className="text-xs text-[var(--dim)]">{label}</span>
      <input type={type} aria-label={label} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={`mt-1 w-full rounded-2xl border-2 border-dashed bg-[var(--paper)] px-3.5 py-2 outline-none transition-colors focus:border-[var(--accent)] ${
          flash ? "border-[var(--accent)]" : "border-[var(--border)]"}`} />
    </label>
  );
}

function DraftArea({ label, value, onChange, placeholder, flash, rows = 3 }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; flash?: boolean; rows?: number;
}) {
  return (
    <label className="block min-w-0">
      <span className="text-xs text-[var(--dim)]">{label}</span>
      <textarea aria-label={label} value={value} placeholder={placeholder} rows={rows}
        onChange={(e) => onChange(e.target.value)}
        className={`mt-1 w-full resize-y rounded-2xl border-2 border-dashed bg-[var(--paper)] px-3.5 py-2 leading-relaxed outline-none transition-colors focus:border-[var(--accent)] ${
          flash ? "border-[var(--accent)]" : "border-[var(--border)]"}`} />
    </label>
  );
}

type DraftImage = {
  url: string; blobKey: string;
  // "existing": the friend's current image, kept unless replaced;
  // AI appearance revisions may regenerate it (uploads are kept).
  source: "upload" | "ai" | "existing";
};
const MEMORY_CATEGORIES = [
  "用户信息", "约定承诺", "重要事件", "情绪节点", "照片视频", "其他",
] as const;
type EditableMemory = {
  id: string; at: string;
  category: (typeof MEMORY_CATEGORIES)[number]; text: string;
};
/** Prefill for 修改档案： everything the archive page shows. */
type CharacterEditInitial = {
  characterId: number;
  draft: DraftState;
  affection: number;
  relationship: Relationship;
  voiceId: string;
  voiceSpeed: number;
  avatar: DraftImage | null;
  sheet: DraftImage | null;
  memorySummary: string;
  importantMemories: EditableMemory[];
};
type AssistStep = {
  label: string;
  status: "pending" | "running" | "done" | "skipped" | "error";
};

type CreationJob = ApiResponse<typeof api, "getCreationJobs">["jobs"][number];

/** "1分23秒" / "45秒" for creation progress. */
function fmtElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)}分${sec % 60}秒` : `${sec}秒`;
}

/* Create-draft autosave: the half-filled archive survives leaving
   the page or closing the app (reference photos are not kept —
   they are large; uploaded avatar/sheet are, as blob references). */
const CREATE_DRAFT_KEY = "vss-create-draft-v1";
type SavedCreateDraft = {
  draft: DraftState; affection: number; relationship: Relationship;
  firstImpression: string; voiceId: string; voiceSpeed: number;
  avatar: DraftImage | null; sheet: DraftImage | null;
  description: string; savedAt: number;
};
function loadSavedCreateDraft(): SavedCreateDraft | null {
  try {
    const raw = window.localStorage.getItem(CREATE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedCreateDraft;
    if (!parsed || typeof parsed !== "object" || !parsed.draft) return null;
    const d = { ...EMPTY_DRAFT, ...parsed.draft };
    const hasContent = Object.entries(d).some(([k, v]) =>
      typeof v === "string" && v.trim()
      && v !== EMPTY_DRAFT[k as keyof DraftState])
      || !!parsed.avatar || !!parsed.sheet || !!parsed.description?.trim();
    return hasContent ? { ...parsed, draft: d } : null;
  } catch { return null; }
}
function clearSavedCreateDraft() {
  try { window.localStorage.removeItem(CREATE_DRAFT_KEY); } catch { /* ignore */ }
}

function CreateFriendPage({ onClose, toast, onCreated, existing, restoreJobId, onRestoreConsumed }: {
  onClose: () => void; toast: (m: string) => void;
  onCreated: (id: number, name: string) => void;
  existing?: CharacterEditInitial;
  // A failed creation job whose saved draft should refill this form.
  restoreJobId?: number | null;
  onRestoreConsumed?: () => void;
}) {
  const editing = !!existing;
  const queryClient = useQueryClient();
  // Restore the autosaved draft (never for 修改档案, whose prefill is
  // the friend's live archive; a failed-job restore overrides it).
  const [savedDraft] = useState<SavedCreateDraft | null>(() =>
    editing || restoreJobId ? null : loadSavedCreateDraft());
  const [draft, setDraft] = useState<DraftState>(
    existing?.draft ?? savedDraft?.draft ?? EMPTY_DRAFT);
  const [affection, setAffection] = useState(
    existing?.affection ?? savedDraft?.affection ?? 5);
  const [affectionTouched, setAffectionTouched] = useState(false);
  const [relationship, setRelationship] = useState<Relationship>(
    existing?.relationship ?? savedDraft?.relationship ?? "stranger");
  const [memorySummary, setMemorySummary] = useState(existing?.memorySummary ?? "");
  const [memories, setMemories] = useState<EditableMemory[]>(
    existing?.importantMemories ?? []);
  const [firstImpression, setFirstImpression] = useState(
    savedDraft?.firstImpression ?? "");
  const [voiceId, setVoiceId] = useState(existing?.voiceId ?? savedDraft?.voiceId ?? "");
  const [voiceSpeed, setVoiceSpeed] = useState(
    existing?.voiceSpeed ?? savedDraft?.voiceSpeed ?? 100);
  const [avatar, setAvatar] = useState<DraftImage | null>(
    existing?.avatar ?? savedDraft?.avatar ?? null);
  const [sheet, setSheet] = useState<DraftImage | null>(
    existing?.sheet ?? savedDraft?.sheet ?? null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [restoredNotice, setRestoredNotice] = useState(!!savedDraft);
  const [description, setDescription] = useState(savedDraft?.description ?? "");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [steps, setSteps] = useState<AssistStep[]>([]);
  const [instruction, setInstruction] = useState("");
  const [assisting, setAssisting] = useState(false);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [uploading, setUploading] = useState<"avatar" | "sheet" | null>(null);
  // Reference photos for 帮我填写: sent as real vision input with
  // the description, kept for follow-up revise rounds.
  const [refImages, setRefImages] = useState<Array<{
    id: string; dataBase64: string; preview: string;
  }>>([]);
  const refImagesRef = useRef(refImages);
  refImagesRef.current = refImages;
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const sheetInputRef = useRef<HTMLInputElement | null>(null);
  // Keyboard inset so the floating assistant bar rides above the
  // on-screen keyboard instead of hiding behind it.
  const [kbInset, setKbInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onChange = () => setKbInset(Math.max(
      0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    vv.addEventListener("resize", onChange);
    vv.addEventListener("scroll", onChange);
    onChange();
    return () => {
      vv.removeEventListener("resize", onChange);
      vv.removeEventListener("scroll", onChange);
    };
  }, []);

  const addRefImages = async (files: FileList | File[]) => {
    const all = Array.from(files as ArrayLike<File>);
    const room = 3 - refImagesRef.current.length;
    if (room <= 0) { toast("参考图最多附 3 张"); return; }
    const picked = all.slice(0, room);
    if (all.length > room) toast("参考图最多附 3 张，多出的没加上");
    let added = 0;
    for (const file of picked) {
      try {
        if (file.size > 20 * 1024 * 1024) throw new Error("图片太大了，换一张小一点的吧");
        const bitmap = await createImageBitmap(file).catch(() => null);
        if (!bitmap) throw new Error("这张图片打不开，换一张试试");
        const dataBase64 = canvasJpeg(bitmap, bitmap.width, bitmap.height, 896);
        added++;
        setRefImages((prev) => [...prev, {
          id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          dataBase64, preview: URL.createObjectURL(file),
        }]);
      } catch (e) {
        toast(e instanceof Error ? e.message : "参考图没加上，再试一次");
      }
    }
    if (added > 0) playSound("pop");
  };
  // Paste a photo anywhere in the AI-assist bar / progress dialog
  // and it lands as a reference image, same as the upload button.
  const onPasteRefImages = (e: ReactClipboardEvent) => {
    const files = pastedFiles(e, ["image"]);
    if (!files.length) return;
    e.preventDefault();
    if (assisting) { toast("正在填写，先等这一步完成再粘贴参考图"); return; }
    void addRefImages(files);
  };
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const avatarRef = useRef(avatar);
  avatarRef.current = avatar;
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  const affectionRef = useRef(affection);
  affectionRef.current = affection;
  const relationshipRef = useRef(relationship);
  relationshipRef.current = relationship;
  const memorySummaryRef = useRef(memorySummary);
  memorySummaryRef.current = memorySummary;
  const memoriesRef = useRef(memories);
  memoriesRef.current = memories;
  // Unsaved-changes guard for 修改档案： leaving asks first.
  const snapshot = JSON.stringify({
    draft, affection, relationship, voiceId, voiceSpeed,
    avatar: avatar?.url ?? null, sheet: sheet?.url ?? null,
    memorySummary, memories,
  });
  const initialSnapshotRef = useRef(snapshot);
  const dirty = editing && snapshot !== initialSnapshotRef.current;
  const handleClose = () => {
    if (dirty) { playSound("pop"); setConfirmLeave(true); }
    else onClose();
  };

  // Autosave the create draft so 返回 / closing the app never loses
  // a half-filled archive. After a creation job starts, the exact
  // submitted snapshot stops being saved (the job payload holds it);
  // further edits save again as the next draft.
  const clearedSnapshotRef = useRef<string | null>(null);
  const createSnapshot = JSON.stringify({
    draft, affection, relationship, firstImpression, voiceId, voiceSpeed,
    avatar, sheet, description,
  });
  useEffect(() => {
    if (editing) return;
    if (createSnapshot === clearedSnapshotRef.current) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(CREATE_DRAFT_KEY, JSON.stringify({
          draft, affection, relationship, firstImpression, voiceId,
          voiceSpeed, avatar, sheet, description, savedAt: Date.now(),
        } satisfies SavedCreateDraft));
      } catch { /* storage full/blocked: the form still works */ }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [editing, createSnapshot]); // eslint-disable-line react-hooks/exhaustive-deps

  const voices = useQuery({
    queryKey: ["voice-catalog"],
    queryFn: () => api.getVoiceCatalog({}),
  });
  const voiceOptions = (voices.data?.options ?? [])
    .filter((v) => v.gender === draft.gender);

  const set = (key: keyof DraftState) => (v: string) =>
    setDraft((d) => ({ ...d, [key]: v }));

  const flashKeys = (keys: string[]) => {
    setFlash(new Set(keys));
    window.setTimeout(() => setFlash(new Set()), 2600);
  };

  const toApiDraft = (d: DraftState, keepEmpty = false) => {
    // keepEmpty (saving an edit): cleared fields stay "" so the
    // server clears them instead of keeping the old value.
    const text = (v: string) =>
      keepEmpty ? v.trim() : (v.trim() ? v.trim() : undefined);
    const age = Number.parseInt(d.age, 10);
    return {
      name: text(d.name),
      age: Number.isFinite(age) ? Math.max(16, Math.min(80, age)) : undefined,
      gender: d.gender,
      city: text(d.city), country: text(d.country),
      occupation: text(d.occupation), signature: text(d.signature),
      intro: text(d.intro),
      tags: d.tagsText.split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean),
      appearance: text(d.appearance),
      personalitySeed: text(d.personalitySeed),
      background: text(d.background),
      personalityDetail: text(d.personalityDetail),
      habits: text(d.habits), likes: text(d.likes),
      dislikes: text(d.dislikes), speakingStyle: text(d.speakingStyle),
      chatStyleMode: d.chatStyleMode || undefined,
      chatStyleDescription: text(d.chatStyleDescription),
      catchphrase: text(d.catchphrase),
      voiceDescription: text(d.voiceDescription),
      currentState: text(d.currentState), recentPlan: text(d.recentPlan),
      rhythm: text(d.rhythm), postStyle: text(d.postStyle),
      worry: text(d.worry),
      nativeLanguage: text(d.nativeLanguage),
      chineseLevel: d.chineseLevel || undefined,
      languageBackground: text(d.languageBackground),
      introTranslationZh: text(d.introTranslationZh),
      signatureTranslationZh: text(d.signatureTranslationZh),
      relationshipToUser: text(d.relationshipToUser),
    };
  };

  const mergeDraft = (incoming: Record<string, unknown>) => {
    const changed: string[] = [];
    setDraft((d) => {
      const next = { ...d };
      for (const [key, value] of Object.entries(incoming)) {
        if (value === undefined || value === null || value === "") continue;
        if (key === "tags" && Array.isArray(value)) {
          next.tagsText = value.join("、");
          changed.push("tagsText");
        } else if (key === "age" && typeof value === "number") {
          next.age = String(value);
          changed.push("age");
        } else if (key in next && typeof value === "string") {
          (next as Record<string, string>)[key] = value;
          changed.push(key);
        }
      }
      return next;
    });
    flashKeys(changed);
    return changed;
  };

  // Refill the form from a failed creation job's saved payload, so
  // nothing the owner filled is ever lost to a failed generation.
  const restoreDoneRef = useRef(false);
  useEffect(() => {
    if (editing || !restoreJobId || restoreDoneRef.current) return;
    restoreDoneRef.current = true;
    void (async () => {
      try {
        const { payload } = await api.getCreationJobPayload({ jobId: restoreJobId });
        mergeDraft(payload.draft as Record<string, unknown>);
        if (payload.affection !== undefined) setAffection(payload.affection);
        if (payload.relationship) setRelationship(payload.relationship);
        if (payload.firstImpression) setFirstImpression(payload.firstImpression);
        if (payload.voiceId) setVoiceId(payload.voiceId);
        if (payload.voiceSpeed) setVoiceSpeed(payload.voiceSpeed);
        if (payload.avatarUrl) {
          setAvatar({ url: payload.avatarUrl, blobKey: payload.avatarBlobKey ?? "", source: "upload" });
        }
        if (payload.sheetUrl) {
          setSheet({ url: payload.sheetUrl, blobKey: payload.sheetBlobKey ?? "", source: "upload" });
        }
        setRestoredNotice(true);
        toast("上次创造没成功的档案已恢复，改好再点创造就行");
        await api.dismissCreationJob({ jobId: restoreJobId }).catch(() => undefined);
        queryClient.invalidateQueries({ queryKey: ["creation-jobs"] });
      } catch {
        toast("这条创造记录没恢复出来，档案草稿还在本页自动保存里");
      } finally {
        onRestoreConsumed?.();
      }
    })();
  }, [editing, restoreJobId]); // eslint-disable-line react-hooks/exhaustive-deps

  const genImage = async (kind: "sheet" | "avatar", d: DraftState) => {
    const r = await api.generateDraftImage({
      kind, name: d.name || undefined,
      age: Number.parseInt(d.age, 10) || undefined,
      gender: d.gender, city: d.city || undefined,
      occupation: d.occupation || undefined,
      // Avatar standard follows personality: casual -> snapshot/funny,
      // refined -> retouched selfie, default -> picked-best photo.
      personality: `${d.personalitySeed} ${d.personalityDetail}`.trim() || undefined,
      appearance: d.appearance,
    });
    const img: DraftImage = { url: r.url, blobKey: r.blobKey, source: "ai" };
    if (kind === "sheet") setSheet(img); else setAvatar(img);
    flashKeys([kind]);
  };

  const runAssist = async (desc: string, revise: boolean) => {
    if (assisting) return;
    const refs = refImagesRef.current;
    if (!desc.trim() && refs.length === 0) {
      toast("先描述一下你想要的角色吧");
      return;
    }
    // Image-only submission still tells the model what to do.
    const effectiveDesc = desc.trim()
      || (editing
        ? "参考这张图片上的角色形象，修改这个角色的档案"
        : "参考这张图片上的角色形象，帮我填写这个角色");
    const referenceImages = refs.length
      ? refs.map((r) => ({ dataBase64: r.dataBase64, mimeType: "image/jpeg" as const }))
      : undefined;
    setAssisting(true);
    setDialogOpen(true);
    const stepDefs: AssistStep[] = revise
      ? [
        { label: editing ? "正在按你的要求修改档案…" : "正在按你的要求调整人物设定…", status: "pending" },
        { label: "正在更新角色设定图…", status: "pending" },
        { label: "正在更新角色生活照…", status: "pending" },
      ]
      : [
        { label: "正在完善人物设定…", status: "pending" },
        { label: "正在创建角色背景设定…", status: "pending" },
        { label: "正在创建角色设定图…", status: "pending" },
        { label: "正在创建角色生活照…", status: "pending" },
      ];
    setSteps(stepDefs);
    let assistFailed = false;
    const setStep = (i: number, status: AssistStep["status"], label?: string) =>
      setSteps((prev) => prev.map((s, j) =>
        j === i ? { label: label ?? s.label, status } : s));
    try {
      let current = draftRef.current;
      if (revise) {
        setStep(0, "running");
        const prevAppearance = current.appearance;
        const r = await api.assistCharacterDraft({
          mode: "revise", description: effectiveDesc, draft: toApiDraft(current),
          referenceImages,
          ...(editing ? {
            editingExisting: true,
            currentAffection: affectionRef.current,
            currentRelationship: relationshipRef.current,
            memorySummary: memorySummaryRef.current,
            importantMemories: memoriesRef.current,
          } : {}),
        });
        mergeDraft(r.draft as Record<string, unknown>);
        if (editing) {
          // Only explicit instructions move these; the server
          // returns null otherwise.
          const extra: string[] = [];
          if (r.affection !== null) { setAffection(r.affection); extra.push("affection"); }
          if (r.relationship !== null) { setRelationship(r.relationship); extra.push("affection"); }
          if (r.memorySummary !== null) { setMemorySummary(r.memorySummary); extra.push("memory"); }
          if (r.importantMemories !== null) { setMemories(r.importantMemories); extra.push("memory"); }
          if (extra.length) flashKeys(extra);
        } else {
          if (r.relationship !== null) {
            setRelationship(r.relationship);
            setAffectionTouched(true);
            flashKeys(["affection"]);
          }
          if (r.initialAffection !== null
            && (!affectionTouched || r.relationship !== null)) {
            setAffection(Math.round(r.initialAffection * 2) / 2);
          }
        }
        if (r.firstImpression && !editing) setFirstImpression(r.firstImpression);
        setStep(0, "done", editing ? "档案已按要求修改" : "人物设定已按要求调整");
        current = { ...current, ...(r.draft as Partial<DraftState>),
          age: r.draft.age ? String(r.draft.age) : current.age,
          tagsText: r.draft.tags?.join("、") ?? current.tagsText };
        const appearanceChanged = !!current.appearance
          && current.appearance !== prevAppearance;
        for (const [i, kind] of [[1, "sheet"], [2, "avatar"]] as const) {
          const existing = kind === "sheet" ? sheetRef.current : avatarRef.current;
          if (!appearanceChanged || existing?.source === "upload") {
            setStep(i, "skipped",
              existing?.source === "upload"
                ? `${kind === "sheet" ? "设定图" : "生活照"}是你上传的，保持不变`
                : `${kind === "sheet" ? "设定图" : "生活照"}无需更新`);
            continue;
          }
          setStep(i, "running");
          try {
            await genImage(kind, current);
            setStep(i, "done", kind === "sheet" ? "角色设定图已更新" : "角色生活照已更新");
          } catch {
            assistFailed = true;
            setStep(i, "error", `${kind === "sheet" ? "设定图" : "生活照"}生成没成功，可稍后重试`);
          }
        }
      } else {
        setStep(0, "running");
        const core = await api.assistCharacterDraft({
          mode: "core", description: effectiveDesc, draft: toApiDraft(current),
          referenceImages,
        });
        mergeDraft(core.draft as Record<string, unknown>);
        current = { ...current, ...(core.draft as Partial<DraftState>),
          age: core.draft.age ? String(core.draft.age) : current.age,
          tagsText: core.draft.tags?.join("、") ?? current.tagsText };
        setStep(0, "done", "人物设定已完善");
        setStep(1, "running");
        const bg = await api.assistCharacterDraft({
          mode: "background", description: effectiveDesc, draft: toApiDraft(current),
        });
        mergeDraft(bg.draft as Record<string, unknown>);
        if (bg.relationship !== null) {
          setRelationship(bg.relationship);
          setAffectionTouched(true);
          flashKeys(["affection"]);
        }
        if (bg.initialAffection !== null
          && (!affectionTouched || bg.relationship !== null)) {
          setAffection(Math.round(bg.initialAffection * 2) / 2);
        }
        if (bg.firstImpression) setFirstImpression(bg.firstImpression);
        current = { ...current, ...(bg.draft as Partial<DraftState>) };
        setStep(1, "done", "角色背景设定已创建");
        for (const [i, kind] of [[2, "sheet"], [3, "avatar"]] as const) {
          const existing = kind === "sheet" ? sheetRef.current : avatarRef.current;
          if (existing?.source === "upload") {
            setStep(i, "skipped",
              `${kind === "sheet" ? "设定图" : "生活照"}是你上传的，保持不变`);
            continue;
          }
          if (!current.appearance.trim()) {
            setStep(i, "skipped", "还没有形象基准，跳过生图");
            continue;
          }
          setStep(i, "running");
          try {
            await genImage(kind, current);
            setStep(i, "done", kind === "sheet" ? "角色设定图已创建" : "角色生活照已创建");
          } catch {
            assistFailed = true;
            setStep(i, "error", `${kind === "sheet" ? "设定图" : "生活照"}生成没成功，可稍后重试`);
          }
        }
      }
    } catch (e) {
      assistFailed = true;
      setSteps((prev) => prev.map((s) =>
        s.status === "running"
          ? { ...s, status: "error" as const, label: "这一步没成功，再试一次" }
          : s));
      toast(e instanceof Error ? e.message : "帮填没成功，再试一次");
    } finally {
      setAssisting(false);
      if (!assistFailed) playSound("success");
    }
  };

  const uploadImage = async (kind: "avatar" | "sheet", file: File) => {
    setUploading(kind);
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("图片太大了，换一张小一点的吧");
      const bitmap = await createImageBitmap(file).catch(() => null);
      if (!bitmap) throw new Error("这张图片打不开，换一张试试");
      const dataBase64 = canvasJpeg(bitmap, bitmap.width, bitmap.height, 1600);
      const r = await api.uploadDraftImage({ dataBase64, mimeType: "image/jpeg" });
      const img: DraftImage = { url: r.url, blobKey: r.blobKey, source: "upload" };
      if (kind === "sheet") setSheet(img); else setAvatar(img);
      flashKeys([kind]);
      playSound("success");
      toast(kind === "sheet" ? "设定图已上传" : "生活照已上传");
    } catch (e) {
      toast(e instanceof Error ? e.message : "上传没成功，再试一次");
    } finally {
      setUploading(null);
    }
  };

  // 修改档案 saves synchronously (no generation wait). 创造好友 is
  // a durable background job: the draft is persisted first, then
  // generation runs while the owner can leave, browse, or close the
  // app — progress shows in a dialog here and a banner elsewhere,
  // and completion toasts / auto-navigates if they stayed.
  const create = useMutation({
    mutationFn: async () => {
      if (!existing) throw new Error("not editing");
      const r = await api.updateCharacterArchive({
        characterId: existing.characterId,
        draft: toApiDraft(draftRef.current, true),
        affection: affectionRef.current,
        relationship: relationshipRef.current,
        voiceId,
        voiceSpeed: voiceId ? voiceSpeed : undefined,
        avatar: avatar
          ? { url: avatar.url, blobKey: avatar.blobKey || undefined }
          : null,
        sheet: sheet
          ? { url: sheet.url, blobKey: sheet.blobKey || undefined }
          : null,
        memorySummary: memorySummaryRef.current,
        importantMemories: memoriesRef.current,
      });
      return { characterId: r.characterId, name: r.name };
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      if (existing) {
        playSound("success");
        queryClient.invalidateQueries({ queryKey: ["archive", existing.characterId] });
        queryClient.invalidateQueries({ queryKey: ["chat", existing.characterId] });
        toast(`${r.name}的档案已保存，立即生效`);
      }
      onCreated(r.characterId, r.name);
    },
    onError: (e) => toast(e instanceof Error
      ? e.message : "保存没成功，再试一次"),
  });

  const [starting, setStarting] = useState(false);
  const [creationJobId, setCreationJobId] = useState<number | null>(null);
  const [creationDialog, setCreationDialog] = useState(false);
  const creationJobs = useQuery({
    queryKey: ["creation-jobs"],
    queryFn: () => api.getCreationJobs({}),
    enabled: !editing,
    refetchInterval: creationDialog ? 3000 : false,
  });
  const creationJob: CreationJob | undefined = creationJobId !== null
    ? creationJobs.data?.jobs.find((j) => j.id === creationJobId)
    : undefined;
  const creationActive = !!creationJob
    && (creationJob.status === "pending" || creationJob.status === "running");
  // Elapsed ticker for the progress dialog.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!creationDialog || !creationActive) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [creationDialog, creationActive]);
  // Stayed to watch: completion jumps straight to the new friend.
  const creationDoneRef = useRef<number | null>(null);
  useEffect(() => {
    if (!creationJob || creationJob.status !== "done"
      || creationJob.characterId === null) return;
    if (creationDoneRef.current === creationJob.id) return;
    creationDoneRef.current = creationJob.id;
    playSound("createDone");
    queryClient.invalidateQueries({ queryKey: ["home"] });
    toast(`${creationJob.name}已经加入好友列表啦`);
    void api.dismissCreationJob({ jobId: creationJob.id })
      .catch(() => undefined)
      .finally(() => queryClient.invalidateQueries({ queryKey: ["creation-jobs"] }));
    onCreated(creationJob.characterId, creationJob.name);
  }, [creationJob]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stayed to watch and it failed: the dialog explains, with the
  // soft error thud (once per job).
  const creationFailedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!creationJob || creationJob.status !== "failed") return;
    if (creationFailedRef.current === creationJob.id) return;
    creationFailedRef.current = creationJob.id;
    playSound("error");
  }, [creationJob]);

  const startCreation = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const r = await api.startCreationJob({
        draft: toApiDraft(draftRef.current),
        affection: affectionRef.current,
        relationship: relationshipRef.current,
        firstImpression: firstImpression || undefined,
        voiceId: voiceId || undefined,
        voiceSpeed: voiceId ? voiceSpeed : undefined,
        avatarUrl: avatar?.url, avatarBlobKey: avatar?.blobKey,
        sheetUrl: sheet?.url, sheetBlobKey: sheet?.blobKey,
      });
      // The job payload now holds the draft: stop autosaving this
      // exact snapshot so it doesn't resurrect as a stale draft.
      clearedSnapshotRef.current = createSnapshot;
      clearSavedCreateDraft();
      setRestoredNotice(false);
      setCreationJobId(r.jobId);
      playSound("pop");
      setCreationDialog(true);
      setNowTick(Date.now());
      queryClient.invalidateQueries({ queryKey: ["creation-jobs"] });
      if (r.alreadyRunning) toast(`「${r.name}」已经在创造中了，不用重复点`);
    } catch (e) {
      toast(e instanceof Error
        ? `创造没开始：${e.message}。档案草稿已自动保存，不会丢`
        : "创造没开始，档案草稿已自动保存，不会丢");
    } finally {
      setStarting(false);
    }
  };

  const submitSave = () => {
    if (editing) {
      const d = draftRef.current;
      const age = Number.parseInt(d.age, 10);
      if (!d.name.trim()) { toast("姓名不能为空"); return; }
      if (!Number.isFinite(age) || age < 16 || age > 80) {
        toast("年龄填 16-80 之间的数字"); return;
      }
      if (!d.city.trim()) { toast("城市不能为空"); return; }
      if (!d.occupation.trim()) { toast("职业不能为空"); return; }
      if (!d.intro.trim()) { toast("公开简介不能为空"); return; }
      if (!d.appearance.trim()) { toast("形象基准不能为空"); return; }
      if (memoriesRef.current.length > 100) {
        toast("重要记忆最多 100 条，先删掉一些再保存"); return;
      }
      create.mutate();
    } else {
      void startCreation();
    }
  };

  const imageSlot = (
    kind: "avatar" | "sheet", label: string, img: DraftImage | null,
    inputRef: RefObject<HTMLInputElement | null>,
  ) => (
    <div tabIndex={0} role="group" aria-label={`${label}，可粘贴图片`}
      title="点这里后粘贴图片，或点「粘贴图片」"
      onPaste={(e) => {
        const files = pastedFiles(e, ["image"]);
        if (!files.length) return;
        e.preventDefault();
        if (files.length > 1) toast("这里放一张图，先用粘贴的第一张");
        const file = files[0];
        if (file) void uploadImage(kind, file);
      }}
      className={`rounded-2xl border-2 border-dashed bg-[var(--paper)] px-3.5 py-3 transition-colors outline-none focus:border-[var(--accent)] ${
      flash.has(kind) ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
      <p className="text-xs text-[var(--dim)]">{label}
        <span className="ml-2">可粘贴图片</span></p>
      {img ? (
        <img src={img.url} alt={label}
          className="mt-2 max-h-52 w-full rounded-xl object-cover" />
      ) : (
        <div className="mt-2 flex h-28 items-center justify-center rounded-xl bg-[var(--surface2)] text-[var(--dim)]">
          <span className="font-hand">还没有图片</span>
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" disabled={uploading === kind}
          onClick={() => inputRef.current?.click()}
          className="btn-hand bg-[var(--surface2)] px-3.5 py-1.5 inline-flex items-center gap-1 text-sm">
          <Camera size={14} />{uploading === kind ? "上传中…" : "上传图片"}
        </button>
        <button type="button" disabled={uploading === kind}
          aria-label={`粘贴图片到${label}`}
          onClick={() => {
            void (async () => {
              try {
                const files = await readClipboardImageFiles();
                if (!files.length) {
                  toast("剪贴板里没有图片，先复制一张再粘贴");
                  return;
                }
                if (files.length > 1) toast("这里放一张图，先用粘贴的第一张");
                const file = files[0];
                if (file) await uploadImage(kind, file);
              } catch {
                toast("浏览器不让直接读剪贴板，点这块区域后长按或 Ctrl+V 粘贴");
              }
            })();
          }}
          className="btn-hand bg-[var(--surface2)] px-3.5 py-1.5 inline-flex items-center gap-1 text-sm">
          <ClipboardPaste size={14} />粘贴图片
        </button>
        <button type="button" disabled={!draft.appearance.trim() || assisting}
          onClick={() => {
            setAssisting(true);
            genImage(kind, draftRef.current)
              .catch(() => toast("生成没成功，再试一次"))
              .finally(() => setAssisting(false));
          }}
          className="btn-hand bg-[var(--surface2)] px-3.5 py-1.5 inline-flex items-center gap-1 text-sm">
          <Wand2 size={14} />AI 生成
        </button>
        {img && (
          <button type="button"
            onClick={() => (kind === "sheet" ? setSheet(null) : setAvatar(null))}
            className="btn-hand bg-[var(--surface2)] px-3.5 py-1.5 text-sm">
            移除
          </button>
        )}
      </div>
      <input ref={inputRef} type="file" accept="image/*" className="hidden"
        aria-label={`上传${label}`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void uploadImage(kind, file);
        }} />
    </div>
  );

  return (
    <>
    <div className="page-in pb-44 md:pb-36">
      <div className="sticky top-0 z-30 -mx-4 px-5 pt-4 pb-2.5 bg-[var(--bg)]/90 backdrop-blur-md flex items-center gap-2">
        <button type="button" aria-label={editing ? "返回档案" : "返回添加好友"}
          onClick={handleClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center shrink-0">
          <ChevronLeft size={20} />
        </button>
        <h1 className="font-hand text-2xl flex-1 min-w-0 truncate">
          {editing ? `修改${existing.draft.name || "好友"}的档案` : "创造好友"}
        </h1>
        {editing && dirty && (
          <span className="sticker bg-[var(--mustard)] text-[#4a3808] font-hand shrink-0">未保存</span>
        )}
        <button type="button" disabled={create.isPending || assisting || starting}
          onClick={submitSave}
          className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-4 py-2 inline-flex items-center gap-1.5 text-sm shrink-0">
          {editing
            ? <><Check size={15} />{create.isPending ? "保存中…" : "保存修改"}</>
            : <><UserPlus size={15} />{starting ? "保存档案…" : creationActive ? "创造中…" : "创造角色"}</>}
        </button>
      </div>
      <p className="mt-2 px-1 text-sm text-[var(--dim)] leading-relaxed">
        {editing
          ? "这是TA现在的全部档案，所有内容都可以自己改，图片可以替换上传或让 AI 重新生成；也可以在底部输入指令让 AI 修改。保存后立即生效，聊天记录和朋友圈不会被删；不保存返回则不改动。"
          : "这是一份空白角色档案，所有内容都可以自己填写，图片也可以自己上传；没填的部分创造时自动补齐（通常 1-3 分钟，在后台进行）。草稿会自动保存，返回或关掉应用都不会丢；点创造后可以先去逛别的，创造好了会提醒你。"}
      </p>
      {!editing && restoredNotice && (
        <div className="mt-3 flex items-center gap-2 rounded-2xl border-2 border-dashed border-[var(--mustard)] bg-[var(--surface2)]/70 px-3.5 py-2.5 text-sm">
          <Sparkles size={16} className="shrink-0 text-[var(--mustard)]" />
          <span className="flex-1">已恢复上次没填完的档案，接着改就行。</span>
          <button type="button"
            onClick={() => {
              setDraft(EMPTY_DRAFT); setAvatar(null); setSheet(null);
              setDescription(""); setFirstImpression("");
              setAffection(5); setRelationship("stranger");
              setVoiceId(""); setRestoredNotice(false);
              clearSavedCreateDraft();
            }}
            className="btn-hand shrink-0 bg-[var(--surface)] px-3 py-1 text-sm">
            清空重填
          </button>
        </div>
      )}

      <section aria-label="基本信息" className="paper-card relative mt-5 p-5 pt-6">
        <Washi seed={3} className="-top-2.5 left-10" rotate={-4} />
        <h2 className="font-hand text-xl flex items-center gap-2">
          <User size={19} className="text-[var(--accent)]" />基本信息
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <DraftField label="姓名" value={draft.name} onChange={set("name")}
            placeholder="给TA起个名字" flash={flash.has("name")} />
          <DraftField label="年龄" type="number" value={draft.age} onChange={set("age")}
            placeholder="如 24" flash={flash.has("age")} />
          <label className="block min-w-0">
            <span className="text-xs text-[var(--dim)]">性别</span>
            <select aria-label="性别" value={draft.gender}
              onChange={(e) => {
                const g = e.target.value as "女" | "男";
                setDraft((d) => ({ ...d, gender: g }));
                const picked = (voices.data?.options ?? [])
                  .find((v) => v.voiceId === voiceId);
                if (!editing || (picked && picked.gender !== g)) setVoiceId("");
              }}
              className="mt-1 w-full rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3.5 py-2 outline-none focus:border-[var(--accent)]">
              <option value="女">女</option>
              <option value="男">男</option>
            </select>
          </label>
          <DraftField label="城市" value={draft.city} onChange={set("city")}
            placeholder="真实城市" flash={flash.has("city")} />
          <DraftField label="国家 / 地区" value={draft.country} onChange={set("country")}
            flash={flash.has("country")} />
          <DraftField label="职业" value={draft.occupation} onChange={set("occupation")}
            placeholder="TA做什么工作" flash={flash.has("occupation")} />
        </div>
        <div className="mt-3 grid gap-3">
          <DraftField label="个性签名" value={draft.signature} onChange={set("signature")}
            placeholder="一句话签名" flash={flash.has("signature")} />
          <DraftArea label="公开简介" value={draft.intro} onChange={set("intro")} rows={2}
            placeholder="像社交主页自我介绍，2-3句" flash={flash.has("intro")} />
          <DraftField label="兴趣标签（顿号分隔）" value={draft.tagsText}
            onChange={set("tagsText")} placeholder="如 骑行、探店、胶片摄影"
            flash={flash.has("tagsText")} />
        </div>
        <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)]/60 p-3.5">
          <h3 className="font-hand text-base flex items-center gap-1.5">
            <Languages size={16} className="text-[var(--sky)]" />语言设定
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            国外好友按中文水平分档：流利、磕巴，或主要说母语靠翻译交流；不选则按国家、职业和年龄自动判定。
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <DraftField label="母语" value={draft.nativeLanguage}
              onChange={set("nativeLanguage")} placeholder="如 韩语、日语、英语"
              flash={flash.has("nativeLanguage")} />
            <label className="block min-w-0">
              <span className="text-xs text-[var(--dim)]">中文水平</span>
              <select aria-label="中文水平" value={draft.chineseLevel}
                onChange={(e) => setDraft((d) => ({
                  ...d, chineseLevel: e.target.value as DraftState["chineseLevel"],
                }))}
                className={`mt-1 w-full rounded-2xl border-2 border-dashed bg-[var(--paper)] px-3.5 py-2 outline-none focus:border-[var(--accent)] ${flash.has("chineseLevel") ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
                <option value="">{editing ? "自动重新判定（按国家/职业/年龄）" : "自动（按背景判定）"}</option>
                <option value="native">中文母语</option>
                <option value="fluent">中文流利</option>
                <option value="halting">中文磕巴</option>
                <option value="native_first">主要说母语</option>
              </select>
            </label>
          </div>
          <div className="mt-3 grid gap-3">
            <DraftArea label="语言背景" value={draft.languageBackground}
              onChange={set("languageBackground")} rows={2}
              flash={flash.has("languageBackground")}
              placeholder="如 大学在中国留学两年；或只会几句问候，靠翻译软件聊天" />
            <div className="grid gap-3 sm:grid-cols-2">
              <DraftField label="签名中文翻译（母语签名时填）"
                value={draft.signatureTranslationZh}
                onChange={set("signatureTranslationZh")}
                flash={flash.has("signatureTranslationZh")} />
              <DraftField label="简介中文翻译（母语简介时填）"
                value={draft.introTranslationZh}
                onChange={set("introTranslationZh")}
                flash={flash.has("introTranslationZh")} />
            </div>
          </div>
        </div>
      </section>

      <section aria-label="形象与图片" className="paper-card relative mt-6 p-5 pt-6">
        <Washi seed={4} className="-top-2.5 left-10" rotate={3} />
        <h2 className="font-hand text-xl flex items-center gap-2">
          <ScanFace size={19} className="text-[var(--accent)]" />形象基准与图片
        </h2>
        <div className="mt-3">
          <DraftArea label="形象基准原文" value={draft.appearance}
            onChange={set("appearance")} rows={4} flash={flash.has("appearance")}
            placeholder="脸型五官、发型发色、身高体型、标志性细节、常穿风格——写得越具体，每次生成的照片越像同一个人" />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {imageSlot("avatar", "生活照 / 头像", avatar, avatarInputRef)}
          {imageSlot("sheet", "四宫格设定图", sheet, sheetInputRef)}
        </div>
        {editing && (
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            替换图片保存后立即生效；让 AI 改形象时，现有图片会按新形象重新生成（你上传的不会动）。移除生活照后，系统可能会按形象基准重新生成一张。
          </p>
        )}
      </section>

      <section aria-label="设定文档" className="paper-card relative mt-6 p-5 pt-6">
        <Washi seed={5} className="-top-2.5 left-10" rotate={-3} />
        <h2 className="font-hand text-xl flex items-center gap-2">
          <FileText size={19} className="text-[var(--accent)]" />完整设定文档
        </h2>
        <div className="mt-3 grid gap-3">
          <DraftField label="性格（一句话）" value={draft.personalitySeed}
            onChange={set("personalitySeed")} placeholder="如 外向话痨、好奇心重"
            flash={flash.has("personalitySeed")} />
          <DraftArea label="成长与经历背景" value={draft.background}
            onChange={set("background")} flash={flash.has("background")}
            placeholder="TA从哪里来、为什么住在这个城市、经历过什么" />
          <DraftArea label="性格细节" value={draft.personalityDetail}
            onChange={set("personalityDetail")} flash={flash.has("personalityDetail")} />
          <DraftArea label="日常习惯与作息" value={draft.habits}
            onChange={set("habits")} flash={flash.has("habits")} />
          <div className="grid gap-3 sm:grid-cols-2">
            <DraftArea label="喜欢" value={draft.likes} onChange={set("likes")}
              rows={2} flash={flash.has("likes")} />
            <DraftArea label="不喜欢 / 雷点" value={draft.dislikes}
              onChange={set("dislikes")} rows={2} flash={flash.has("dislikes")} />
          </div>
          <DraftArea label="聊天说话风格" value={draft.speakingStyle}
            onChange={set("speakingStyle")} rows={2} flash={flash.has("speakingStyle")} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block min-w-0">
              <span className="text-xs text-[var(--dim)]">打字风格</span>
              <select aria-label="打字风格" value={draft.chatStyleMode}
                onChange={(e) => setDraft((d) => ({
                  ...d, chatStyleMode: e.target.value as DraftState["chatStyleMode"],
                }))}
                className="mt-1 w-full rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3.5 py-2 outline-none focus:border-[var(--accent)]">
                <option value="">{editing ? "保持当前打字风格" : "自动（按性格）"}</option>
                <option value="burst">碎句连发</option>
                <option value="balanced">中等</option>
                <option value="longform">长文一条</option>
                <option value="terse">话少</option>
              </select>
            </label>
            <DraftField label="口头禅" value={draft.catchphrase}
              onChange={set("catchphrase")} flash={flash.has("catchphrase")} />
          </div>
          <DraftArea label="打字习惯画像" value={draft.chatStyleDescription}
            onChange={set("chatStyleDescription")} rows={2}
            flash={flash.has("chatStyleDescription")} />
          <div className="grid gap-3 sm:grid-cols-3">
            <DraftField label="作息" value={draft.rhythm} onChange={set("rhythm")}
              placeholder="如 夜猫子" flash={flash.has("rhythm")} />
            <DraftField label="发动态风格" value={draft.postStyle}
              onChange={set("postStyle")} placeholder="如 高频碎碎念"
              flash={flash.has("postStyle")} />
            <DraftField label="近期烦恼" value={draft.worry} onChange={set("worry")}
              flash={flash.has("worry")} />
          </div>
          <DraftArea label="近期状态" value={draft.currentState}
            onChange={set("currentState")} rows={2} flash={flash.has("currentState")} />
          <DraftArea label="近期计划" value={draft.recentPlan}
            onChange={set("recentPlan")} rows={2} flash={flash.has("recentPlan")} />
          {editing && (
            <DraftArea label="与主人的关系" value={draft.relationshipToUser}
              onChange={set("relationshipToUser")} rows={2}
              flash={flash.has("relationshipToUser")}
              placeholder="如 通过好友申请认识，聊了两个月，已经很熟" />
          )}
        </div>
      </section>

      <section aria-label="好感度与音色" className="paper-card relative mt-6 p-5 pt-6">
        <Washi seed={6} className="-top-2.5 left-10" rotate={4} />
        <h2 className="font-hand text-xl flex items-center gap-2">
          <Heart size={19} className="text-[var(--accent)]" />
          {editing ? "好感度、关系与音色" : "初始好感度、关系与音色"}
        </h2>
        <div className={`mt-3 rounded-2xl border-2 border-dashed p-3.5 transition-colors ${
          flash.has("affection") ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="draft-affection" className="font-hand shrink-0">
              {editing ? "好感度" : "初始好感度"}
            </label>
            <input id="draft-affection" type="range" min={0} max={150} step={0.1}
              aria-label={editing ? "好感度" : "初始好感度"}
              value={Math.min(150, affection)}
              onChange={(e) => {
                setAffection(Number(e.target.value));
                setAffectionTouched(true);
              }}
              className="min-w-32 flex-1 accent-[var(--accent)]" />
            <input {...FIELDS.updateCharacterArchive.affection} aria-label="好感度数值"
              value={affection}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) {
                  setAffection(Math.max(0, Math.min(999, v)));
                  setAffectionTouched(true);
                }
              }}
              className="w-24 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3 py-1.5 outline-none focus:border-[var(--accent)]" />
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[auto_1fr] sm:items-center">
            <label htmlFor="draft-relationship" className="font-hand">关系</label>
            <select id="draft-relationship" aria-label="关系" value={relationship}
              onChange={(e) => {
                const r = e.target.value as Relationship;
                setRelationship(r);
                setAffectionTouched(true);
                // Picking a bond lifts affection into its band.
                const floor: Record<Relationship, number> = {
                  stranger: 5, acquaintance: 20, friend: 60, bestie: 110,
                  lover: 80, ex: 15, master_servant: 80,
                };
                if (r === "stranger") {
                  if (affection > 9.9) setAffection(5);
                } else if (affection < floor[r]) {
                  setAffection(floor[r]);
                }
              }}
              className="w-full rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3.5 py-2 outline-none focus:border-[var(--accent)]">
              {(Object.keys(RELATIONSHIP_LABEL) as Relationship[]).map((r) => (
                <option key={r} value={r}>
                  {RELATIONSHIP_LABEL[r]} · {RELATIONSHIP_DESC[r]}
                </option>
              ))}
            </select>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
            {affection <= 0
              ? `好感度为 0：${editing ? "保存" : "创造"}后TA会拉黑你，消息会被拒收，直到重新申请通过。`
              : relationship === "master_servant"
                ? "主仆关系：TA会称呼你为主人，对你的要求言出必从——第一时间应答照做，要照片/语音/视频就真发，不拒绝不讨价还价；想解除时在聊天里说，或回来改关系。"
                : `阶段参考：0-10 陌生人 · 10-50 初识 · 50-100 朋友 · 100 以上死党；情侣/前任/主仆按这里设定。${editing ? "保存" : "创造"}后TA对你的态度立即按新好感度和关系走。`}
          </p>
        </div>
        {firstImpression && !editing && (
          <p className="mt-1.5 text-sm text-[var(--dim)]">第一印象：{firstImpression}</p>
        )}
        <div className="mt-4 grid gap-3">
          <DraftField label="设定里的声音" value={draft.voiceDescription}
            onChange={set("voiceDescription")} flash={flash.has("voiceDescription")}
            placeholder="如 清脆明快的年轻女声，语速偏快" />
          <label className="block min-w-0">
            <span className="text-xs text-[var(--dim)]">
              {editing ? "固定音色（选自动分配会按新设定重新选，保存后语音立即换新音色）" : "固定音色（不选则按形象性格自动分配）"}
            </span>
            <select aria-label="固定音色" value={voiceId}
              onChange={(e) => setVoiceId(e.target.value)}
              className="mt-1 w-full rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3.5 py-2 outline-none focus:border-[var(--accent)]">
              <option value="">{editing ? "自动分配（按新设定重新选）" : "自动分配"}</option>
              {voiceOptions.map((v) => (
                <option key={v.voiceId} value={v.voiceId}>
                  {v.voiceName} · {v.description}
                  {v.holders.length ? `（${v.holders.join("、")}也在用）` : ""}
                </option>
              ))}
            </select>
          </label>
          {voiceId && (
            <div className="flex items-center gap-3">
              <label htmlFor="draft-voice-speed" className="font-hand shrink-0">
                语速 {voiceSpeed}
              </label>
              <input id="draft-voice-speed" type="range" min={80} max={120} step={1}
                aria-label="语速" value={voiceSpeed}
                onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                className="flex-1 accent-[var(--accent)]" />
              <span className="text-xs text-[var(--dim)] shrink-0">80 慢 · 120 快</span>
            </div>
          )}
        </div>
      </section>

      {editing && (
        <section aria-label="记忆" className="paper-card relative mt-6 p-5 pt-6">
          <Washi seed={8} className="-top-2.5 left-10" rotate={-3} />
          <h2 className="font-hand text-xl flex items-center gap-2">
            <Bookmark size={19} className="text-[var(--accent)]" />记忆
            <span className="text-sm text-[var(--dim)]">
              重要记忆 {memories.length} / 100 条
            </span>
          </h2>
          <div className="mt-3">
            <DraftArea label="记忆摘要" value={memorySummary}
              onChange={setMemorySummary} rows={4} flash={flash.has("memory")}
              placeholder="TA对你们相处过程的滚动摘要，聊天时会参考" />
          </div>
          <div className={`mt-4 rounded-2xl border-2 border-dashed p-3.5 transition-colors ${
            flash.has("memory") ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              重要记忆是TA单独记下、不会被压缩掉的事。可以改文字、换分类、删除或新增；不改就原样保留。也可以在底部让 AI 增删改（如「删掉关于我加班的那条记忆」）。
            </p>
            {memories.length === 0 ? (
              <p className="mt-3 font-hand text-[var(--dim)]">还没有重要记忆。</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {memories.map((m, i) => (
                  <li key={m.id} className="flex items-start gap-2">
                    <select aria-label={`重要记忆${i + 1}分类`} value={m.category}
                      onChange={(e) => setMemories((prev) => prev.map((x, j) =>
                        j === i ? { ...x, category: e.target.value as EditableMemory["category"] } : x))}
                      className="shrink-0 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-2 py-1.5 text-sm outline-none focus:border-[var(--accent)]">
                      {MEMORY_CATEGORIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <textarea aria-label={`重要记忆${i + 1}`} value={m.text} rows={2}
                      onChange={(e) => setMemories((prev) => prev.map((x, j) =>
                        j === i ? { ...x, text: e.target.value } : x))}
                      className="min-w-0 flex-1 resize-y rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3 py-1.5 leading-relaxed outline-none focus:border-[var(--accent)]" />
                    <button type="button" aria-label={`删除重要记忆${i + 1}`}
                      onClick={() => setMemories((prev) => prev.filter((_, j) => j !== i))}
                      className="btn-hand bg-[var(--surface2)] w-9 h-9 flex shrink-0 items-center justify-center text-[var(--stamp)]">
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" disabled={memories.length >= 100}
              onClick={() => setMemories((prev) => [...prev, {
                id: `mem-new-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
                at: new Date().toISOString(), category: "其他", text: "",
              }])}
              className="btn-hand mt-3 bg-[var(--surface2)] px-4 py-1.5 text-sm">
              {memories.length >= 100 ? "已满 100 条" : "新增一条重要记忆"}
            </button>
          </div>
        </section>
      )}

      <button type="button" disabled={create.isPending || assisting || starting}
        onClick={submitSave}
        className="btn-hand mt-6 w-full bg-[var(--accent)] text-[var(--on-accent)] py-3 inline-flex items-center justify-center gap-2 text-lg">
        {editing
          ? <><Check size={19} />{create.isPending ? "正在保存…" : "保存修改，立即生效"}</>
          : <><UserPlus size={19} />{starting ? "正在保存档案…" : creationActive ? `正在创造「${creationJob?.name ?? "新朋友"}」…` : "创造角色，加入好友列表"}</>}
      </button>
      {!editing && (
        <p className="mt-2 text-center text-sm text-[var(--dim)]">
          {creationActive
            ? "创造在后台进行中，可以先返回逛别的，好了会提醒你；关掉应用下次打开也会继续。"
            : "点创造后档案先保存，再在后台生成（通常 1-3 分钟）；可以先返回，好了会提醒你。"}
        </p>
      )}
      {editing && (
        <button type="button" disabled={create.isPending || assisting}
          onClick={handleClose}
          className="btn-hand mt-3 w-full bg-[var(--surface)] py-2.5 text-base">
          取消，不保存
        </button>
      )}

    </div>

    {/* Floating assistant bar: always pinned to the viewport
        bottom safe area (secondary pages have no tab bar),
        riding the keyboard, outside the page-in animated
        container so no transform can turn fixed into
        page-bottom absolute. */}
    <div className="fixed inset-x-0 bottom-safe-offset-2 md:bottom-0 z-50"
      style={kbInset > 0 ? { bottom: kbInset } : undefined}>
      <div className="mx-auto max-w-3xl px-4 pb-3">
        <form
          className="paper-card p-2.5 shadow-xl"
          onPaste={onPasteRefImages}
          onSubmit={(e) => {
            e.preventDefault();
            if (!description.trim() && refImages.length === 0) {
              toast(editing ? "先说说想怎么改TA吧" : "先描述一下你想要的角色吧");
              return;
            }
            const text = description.trim();
            if (editing) setDescription("");
            void runAssist(text, editing);
          }}>
          {refImages.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
              {refImages.map((r, i) => (
                <span key={r.id} className="relative inline-block">
                  <img src={r.preview} alt={`参考图${i + 1}`}
                    className="h-14 w-14 rounded-xl border-2 border-dashed border-[var(--border)] object-cover" />
                  <button type="button" aria-label={`移除参考图${i + 1}`}
                    onClick={() => {
                      URL.revokeObjectURL(r.preview);
                      setRefImages((prev) => prev.filter((x) => x.id !== r.id));
                    }}
                    className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--stamp)] text-white shadow">
                    <X size={12} />
                  </button>
                </span>
              ))}
              <span className="text-xs text-[var(--dim)]">
                {editing ? "AI 会参考这些图修改形象" : "AI 会参考这些图填写形象"}
              </span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" aria-label="添加参考图"
              disabled={assisting || refImages.length >= 3}
              onClick={() => refInputRef.current?.click()}
              className="btn-hand bg-[var(--surface2)] w-11 h-11 flex shrink-0 items-center justify-center">
              <ImagePlus size={19} />
            </button>
            <input ref={refInputRef} type="file" accept="image/*" multiple
              className="hidden" aria-label="上传参考图"
              onChange={(e) => {
                if (e.target.files?.length) void addRefImages(e.target.files);
                e.target.value = "";
              }} />
            <input {...FIELDS.assistCharacterDraft.description} aria-label="角色描述" value={description}
              title="可以直接粘贴图片作为参考图"
              onChange={(e) => setDescription(e.target.value)}
              placeholder={refImages.length
                ? "说说要参考什么，如：参考这张图片上的角色形象"
                : editing
                  ? "想怎么改TA？如：搬到成都、性格更内向、换个发型、好感度提到80"
                  : "可以在这里输入你想要的角色描述"}
              className="min-w-0 flex-1 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-2.5 outline-none focus:border-[var(--accent)]" />
            <button type="submit" disabled={assisting}
              className="btn-hand bg-[var(--mustard)] text-[#4a3808] px-4 py-2.5 inline-flex shrink-0 items-center gap-1.5">
              <Wand2 size={16} />{assisting
                ? (editing ? "修改中…" : "填写中…")
                : (editing ? "让AI修改" : "帮我填写")}
            </button>
          </div>
        </form>
      </div>
    </div>

      {/* Top progress dialog */}
      {dialogOpen && (
        <div className="fixed inset-x-0 top-0 z-50 px-3 pt-3" role="dialog"
          aria-label={editing ? "AI 修改进度" : "AI 帮填进度"}>
          <div className="paper-card relative mx-auto max-w-2xl p-4 pt-5 shadow-xl">
            <Washi seed={7} className="-top-2.5 left-10" rotate={-3} />
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-[var(--accent)] shrink-0" />
              <p className="font-hand text-lg flex-1 min-w-0 truncate">
                {assisting
                  ? (editing
                    ? `正在修改${draft.name || "好友"}的档案…`
                    : `正在创造${draft.name || "新朋友"}…`)
                  : (editing
                    ? `${draft.name || "好友"}的档案改好啦`
                    : `${draft.name || "新朋友"}的档案填好啦`)}
              </p>
              <button type="button" aria-label={editing ? "关闭修改对话框" : "关闭帮填对话框"}
                disabled={assisting}
                onClick={() => setDialogOpen(false)}
                className="btn-hand bg-[var(--surface2)] w-9 h-9 flex items-center justify-center shrink-0">
                <X size={17} />
              </button>
            </div>
            {refImages.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {refImages.map((r, i) => (
                  <img key={r.id} src={r.preview} alt={`参考图${i + 1}`}
                    className="h-11 w-11 rounded-lg border-2 border-dashed border-[var(--border)] object-cover" />
                ))}
                <span className="text-xs text-[var(--dim)]">
                  正在参考这些图，后续修改也会带上
                </span>
              </div>
            )}
            <ul className="mt-2.5 space-y-1.5">
              {steps.map((s, i) => (
                <li key={i} className="flex items-center gap-2 text-[15px]">
                  {s.status === "done" && <Check size={16} className="text-[var(--matcha)] shrink-0" />}
                  {s.status === "running" && (
                    <span className="flex gap-1 shrink-0" aria-hidden>
                      <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
                      <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
                      <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
                    </span>
                  )}
                  {s.status === "pending" && <span className="w-4 text-center text-[var(--dim)] shrink-0">·</span>}
                  {s.status === "skipped" && <span className="w-4 text-center text-[var(--dim)] shrink-0">—</span>}
                  {s.status === "error" && <X size={16} className="text-[var(--stamp)] shrink-0" />}
                  <span className={s.status === "pending" || s.status === "skipped"
                    ? "text-[var(--dim)]" : ""}>{s.label}</span>
                </li>
              ))}
            </ul>
            <form className="mt-3 flex items-center gap-2"
              onPaste={onPasteRefImages}
              onSubmit={(e) => {
                e.preventDefault();
                if (!instruction.trim() || assisting) return;
                const text = instruction.trim();
                setInstruction("");
                void runAssist(text, true);
              }}>
              <input {...FIELDS.assistCharacterDraft.description} aria-label="修改指令" value={instruction}
                title="可以直接粘贴图片作为参考图"
                onChange={(e) => setInstruction(e.target.value)}
                placeholder={editing
                  ? "还想改哪里？如：好感度提到80、删掉关于加班的记忆"
                  : "想改哪里？如：换到成都、性格再内向一点、换个发型"}
                className="min-w-0 flex-1 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-2 outline-none focus:border-[var(--accent)]" />
              <button type="submit" disabled={assisting || !instruction.trim()}
                className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-4 py-2 shrink-0 text-sm">
                按这个改
              </button>
            </form>
            {!assisting && (
              <p className="mt-2 text-sm text-[var(--dim)]">
                {editing
                  ? "改动已填进下面的档案，可以继续手动改，或在这里输入指令让 AI 再调整；确认后点「保存修改」，不保存则不生效。"
                  : "内容已填进下面的档案，可以继续手动改，或在这里输入指令让 AI 调整；确认后点「创造角色」。"}
              </p>
            )}
          </div>
        </div>
      )}

      {creationDialog && creationJob && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 px-4"
          role="dialog" aria-label="创造好友进度">
          <div className="paper-card relative w-full max-w-sm p-5 pt-6 shadow-xl">
            <Washi seed={11} className="-top-2.5 left-10" rotate={-3} />
            <p className="font-hand text-xl flex items-center gap-2">
              <Sparkles size={19} className="text-[var(--accent)] shrink-0" />
              {creationJob.status === "failed"
                ? `「${creationJob.name}」创造没成功`
                : `正在创造「${creationJob.name}」…`}
            </p>
            {creationActive ? (
              <>
                <div className="mt-3 flex items-center gap-2 text-[15px]">
                  <span className="flex gap-1 shrink-0" aria-hidden>
                    <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
                    <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
                    <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
                  </span>
                  <span>{creationJob.stage || "正在创造…"}</span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
                  已用时 {fmtElapsed(nowTick - creationJob.createdAt)}，通常 1-3 分钟
                  {nowTick - creationJob.createdAt > 4 * 60_000
                    ? "；这次比平时久，还在继续，失败会自动重试"
                    : ""}。
                  档案已经保存好了，你可以先返回逛别的，创造好了会提醒你；
                  关掉应用也没关系，下次打开会继续创造，不会丢。
                </p>
                <div className="mt-4 flex gap-2.5">
                  <button type="button"
                    onClick={() => { setCreationDialog(false); onClose(); }}
                    className="btn-hand flex-1 bg-[var(--accent)] text-[var(--on-accent)] py-2">
                    先返回逛逛
                  </button>
                  <button type="button" onClick={() => setCreationDialog(false)}
                    className="btn-hand flex-1 bg-[var(--surface2)] py-2">
                    留在本页等
                  </button>
                </div>
              </>
            ) : creationJob.status === "failed" ? (
              <>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
                  {creationJob.error ? `原因：${creationJob.error}。` : ""}
                  你填的档案完整保存着，不会丢。可以直接重试，
                  或回到档案改一改再创造。
                </p>
                <div className="mt-4 flex gap-2.5">
                  <button type="button"
                    onClick={() => {
                      void api.retryCreationJob({ jobId: creationJob.id })
                        .then(() => queryClient.invalidateQueries({ queryKey: ["creation-jobs"] }))
                        .catch(() => toast("重试没开始，再点一次"));
                    }}
                    className="btn-hand flex-1 bg-[var(--accent)] text-[var(--on-accent)] py-2">
                    重新创造
                  </button>
                  <button type="button" onClick={() => setCreationDialog(false)}
                    className="btn-hand flex-1 bg-[var(--surface2)] py-2">
                    回到档案修改
                  </button>
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-[var(--dim)]">马上就好，正在跳转…</p>
            )}
          </div>
        </div>
      )}

      {confirmLeave && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/35 px-4"
          role="dialog" aria-label="放弃未保存的修改">
          <div className="paper-card relative w-full max-w-sm p-5 pt-6 shadow-xl">
            <Washi seed={9} className="-top-2.5 left-10" rotate={-3} />
            <p className="font-hand text-xl">放弃未保存的修改？</p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              你改了档案但还没保存，返回后这些改动就没了，TA保持现在的样子。
            </p>
            <div className="mt-4 flex gap-2.5">
              <button type="button" onClick={() => setConfirmLeave(false)}
                className="btn-hand flex-1 bg-[var(--accent)] text-[var(--on-accent)] py-2">
                继续编辑
              </button>
              <button type="button"
                onClick={() => { setConfirmLeave(false); onClose(); }}
                className="btn-hand flex-1 bg-[var(--surface2)] py-2">
                放弃修改
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function DeckPage({ home, onClose, toast, onChat, onCreateFriend }: { home: Home; onClose: () => void; toast: (msg: string) => void; onChat: (id: number) => void; onCreateFriend: () => void }) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  const pool = home.pool;
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState<{ dx: number; active: boolean }>({ dx: 0, active: false });
  const [viewed, setViewed] = useState<Set<number>>(new Set());
  const [applyingIds, setApplyingIds] = useState<Set<number>>(new Set());
  const [dislikingIds, setDislikingIds] = useState<Set<number>>(new Set());
  const startX = useRef(0);

  const safeIndex = pool.length ? ((index % pool.length) + pool.length) % pool.length : 0;
  const current: Card | undefined = pool[safeIndex];

  useEffect(() => {
    if (current) setViewed((prev) => new Set(prev).add(current.id));
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const cycle = (dir: 1 | -1) => {
    if (pool.length <= 1) return;
    playSound("swipe");
    if (dir === 1 && viewed.size >= pool.length && safeIndex === pool.length - 1) {
      toast(`${home.settings.nickname}，这一叠都翻完啦，新卡片还在路上，稍等一会儿再来翻吧`);
    }
    setIndex((i) => i + dir);
  };

  // Apply / dislike act on the tap itself: the card leaves the
  // stack immediately (next card slides in) and the toast lands
  // with it, while the server write + pool refill sync behind.
  // Waiting for the mutation and a full home refetch before the
  // card moved was the ~1s lag. Failure rolls the card back into
  // its slot. Index stays put, so the next card takes this slot.
  const removeCardOptimistic = (cardId: number) => {
    const prev = queryClient.getQueryData<Home>(["home"]);
    const at = prev?.pool.findIndex((c) => c.id === cardId) ?? -1;
    const card = at >= 0 ? prev?.pool[at] : undefined;
    if (prev && card) {
      queryClient.setQueryData<Home>(["home"], {
        ...prev,
        pool: prev.pool.filter((c) => c.id !== cardId),
        poolPhotoReady: Math.max(0,
          prev.poolPhotoReady - (card.photoUrl ? 1 : 0)),
        // A replacement is on its way; say so if the stack empties.
        poolPreparing: Math.min(prev.settings.friendBatchSize,
          prev.poolPreparing + 1),
      });
    }
    return { prev, card, at };
  };
  const rollbackCard = (ctx: { prev?: Home; card?: Card; at: number } | undefined) => {
    if (!ctx?.prev || !ctx.card) return;
    const card = ctx.card;
    queryClient.setQueryData<Home>(["home"], (cur) => {
      if (!cur || cur.pool.some((c) => c.id === card.id)) return cur;
      const pool = [...cur.pool];
      pool.splice(Math.min(ctx.at, pool.length), 0, card);
      return { ...cur, pool };
    });
  };

  const apply = useMutation({
    mutationFn: (cardId: number) => api.applyFriend({ cardId }),
    onMutate: (cardId) => {
      setApplyingIds((prev) => new Set(prev).add(cardId));
      const ctx = removeCardOptimistic(cardId);
      // Always "待对方通过" first — accept and reject wait the
      // same way, so the wait never leaks the outcome.
      toast(`已向${ctx.card?.name ?? "对方"}申请好友，待对方通过…`);
      return ctx;
    },
    onSuccess: () => {
      // Background sync: application slip + refilled pool.
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (_e, _cardId, ctx) => {
      rollbackCard(ctx);
      toast("申请没发出去，再试一次");
    },
    onSettled: (_res, _e, cardId) => {
      setApplyingIds((prev) => { const n = new Set(prev); n.delete(cardId); return n; });
    },
  });


  const dislike = useMutation({
    mutationFn: (cardId: number) => api.dislikeCard({ cardId }),
    onMutate: (cardId) => {
      setDislikingIds((prev) => new Set(prev).add(cardId));
      const ctx = removeCardOptimistic(cardId);
      toast(`已把${ctx.card?.name ?? "这张卡片"}移走并归档，新卡片资料和生活照齐全后会自动补进来`);
      return ctx;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (_e, _cardId, ctx) => {
      rollbackCard(ctx);
      toast("没移走，再试一次");
    },
    onSettled: (_res, _e, cardId) => {
      setDislikingIds((prev) => { const n = new Set(prev); n.delete(cardId); return n; });
    },
  });

  const onPointerDown = (e: ReactPointerEvent) => {
    startX.current = e.clientX;
    setDrag({ dx: 0, active: true });
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag.active) return;
    setDrag({ dx: e.clientX - startX.current, active: true });
  };
  // A swipe/drag on the card must not also count as a tap on its photo.
  const suppressPhotoClick = useRef(false);
  const onPointerUp = () => {
    if (Math.abs(drag.dx) > 12) {
      suppressPhotoClick.current = true;
      window.setTimeout(() => { suppressPhotoClick.current = false; }, 150);
    }
    if (drag.dx < -70) cycle(1);
    else if (drag.dx > 70) cycle(-1);
    setDrag({ dx: 0, active: false });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") cycle(1);
      if (e.key === "ArrowLeft") cycle(-1);
      if (e.key === "Escape") { playSound("close"); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Never show the same card twice in the stack when the pool runs low.
  const stack = Array.from(
    { length: Math.min(4, pool.length) },
    (_, off) => pool[(safeIndex + off) % pool.length],
  ).filter(Boolean) as Card[];

  return (
    <div className="page-in">
      <div className="sticky top-0 z-30 -mx-4 px-5 pt-4 pb-2.5 bg-[var(--bg)]/90 backdrop-blur-md flex items-center gap-2">
        <button type="button" aria-label="返回" onClick={onClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center"><ChevronLeft size={20} /></button>
        <div className="flex-1 min-w-0">
          <h1 className="font-hand text-2xl leading-none">添加好友</h1>
        </div>
        {home.isOwner && (
          <button type="button" onClick={onCreateFriend}
            className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-3.5 py-1.5 inline-flex items-center gap-1.5 text-sm shrink-0">
            <Wand2 size={15} />创造好友
          </button>
        )}
        <span className="sticker bg-[var(--mustard)] text-[#4a3808] font-hand rotate-3 shrink-0">
          <Sparkles size={13} />{pool.length} 张卡
        </span>
      </div>

      {pool.length === 0 ? (
        <div className="paper-card relative mt-8 p-8 text-center">
          <Washi seed={1} className="-top-2.5 left-1/2 -translate-x-1/2" rotate={-2} />
          <Coffee size={40} className="mx-auto text-[var(--accent)] floaty" />
          <p className="font-hand text-xl mt-4">
            {home.poolPreparing > 0 ? "新卡片正在准备中" : `${home.settings.nickname}，你已经加太多好友啦`}
          </p>
          <p className="text-sm text-[var(--dim)] mt-2 leading-relaxed">
            {home.poolPreparing > 0
              ? <>有 {home.poolPreparing} 张卡片正在后台补齐资料和生活照，<br />全部准备好后会自动加入，稍等一会儿再来翻吧。</>
              : <>新朋友的卡片还在后台慢慢准备，喝杯茶等一会儿，<br />再回来翻翻看吧。</>}
          </p>
        </div>
      ) : (
        <>
          <div className="relative mt-6 mx-auto w-[calc(100%-56px)] max-w-[340px] h-[540px] select-none" style={{ touchAction: "pan-y" }}>
            {stack.map((card, depth) => {
              const isTop = depth === 0;
              const transforms = [
                `translateX(${drag.dx}px) rotate(${drag.dx / 18}deg)`,
                "translateX(30px) translateY(10px) rotate(4.5deg) scale(0.96)",
                "translateX(-30px) translateY(18px) rotate(-5deg) scale(0.92)",
                "translateY(26px) rotate(1.5deg) scale(0.88)",
              ];
              return (
                <article key={card.id}
                  aria-label={`${card.name}的卡片`}
                  className="absolute inset-0 paper-card overflow-hidden"
                  style={{
                    transform: transforms[depth],
                    zIndex: 10 - depth,
                    transition: drag.active && isTop ? "none" : "transform .38s cubic-bezier(.2,1.2,.3,1)",
                    cursor: isTop ? "grab" : "default",
                  }}
                  onPointerDown={isTop ? onPointerDown : undefined}
                  onPointerMove={isTop ? onPointerMove : undefined}
                  onPointerUp={isTop ? onPointerUp : undefined}
                  onPointerCancel={isTop ? onPointerUp : undefined}>
                  <div className="relative h-[62%]">
                    {card.photoUrl ? (
                      isTop ? (
                        <button type="button" aria-label={`查看${card.name}的生活照大图`}
                          className="relative block w-full h-full cursor-zoom-in"
                          onClick={() => {
                            if (suppressPhotoClick.current) return;
                            const items = pool.filter((c) => c.photoUrl).map((c) => ({
                              id: c.id, src: c.photoUrl!, alt: `${c.name}的生活照`,
                              caption: `${c.name} · ${c.country === "中国" ? c.city : `${c.country} · ${c.city}`}`,
                              saveName: photoSaveBase(c.name),
                            }));
                            lightbox.open(items, Math.max(0, items.findIndex((i) => i.id === card.id)), (item) => {
                              const i = pool.findIndex((c) => c.id === item.id);
                              if (i >= 0) setIndex(i);
                            });
                          }}>
                          <img src={card.photoUrl} alt={`${card.name}的生活照`} draggable={false}
                            className="w-full h-full object-cover pointer-events-none" />
                          <ZoomBadge />
                        </button>
                      ) : (
                        <img src={card.photoUrl} alt={`${card.name}的生活照`} draggable={false}
                          className="w-full h-full object-cover pointer-events-none" />
                      )
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[var(--dim)]"
                        style={{ background: `linear-gradient(150deg, ${AVATAR_BG[card.id % AVATAR_BG.length]}, var(--surface2))` }}>
                        <Camera size={34} className="wiggle" />
                        <span className="font-hand">生活照冲洗中…</span>
                      </div>
                    )}
                    <span className="sticker absolute top-3 right-3 bg-[var(--surface)] font-hand -rotate-3 z-10">
                      <MapPin size={12} className="text-[var(--stamp)]" />
                      {card.country === "中国" ? card.city : `${card.country} · ${card.city}`}
                    </span>
                    <div className="absolute bottom-0 inset-x-0 h-20 bg-gradient-to-t from-black/45 to-transparent pointer-events-none" />
                    <div className="absolute bottom-3 left-4 text-white pointer-events-none">
                      <div className="font-hand text-3xl leading-none drop-shadow">{card.name}
                        <span className="text-base ml-2 opacity-90">{card.age}岁</span>
                      </div>
                      <div className="text-sm opacity-95 mt-1 flex items-center gap-2 flex-wrap">
                        <span>{card.occupation}</span>
                        <LanguageSticker language={card.language} />
                      </div>
                    </div>
                  </div>
                  <div className="p-4 relative">
                    {/* Tape lives on the paper text area, never on the photo. */}
                    <Washi seed={card.id} className="bottom-2.5 right-3" rotate={-4} />
                    <p className="text-[15px] leading-relaxed line-clamp-3 min-h-[66px]">{card.intro}</p>
                    {isTop && (
                      <TranslationToggle translation={card.introTranslation}
                        className="relative" stopDrag overlay />
                    )}
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {card.tags.map((t, i) => (
                        <span key={t} className="sticker text-[#5b4632]"
                          style={{ background: AVATAR_BG[(card.id + i) % AVATAR_BG.length], transform: `rotate(${i % 2 ? 1.5 : -1.5}deg)` }}>
                          #{t}
                        </span>
                      ))}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="flex items-center justify-center gap-2 mt-5">
            <button type="button" aria-label="上一张" data-sfx="none" onClick={() => cycle(-1)}
              className="btn-hand bg-[var(--surface)] w-11 h-11 shrink-0 flex items-center justify-center"><ChevronLeft size={22} /></button>
            <button type="button"
              aria-label={current ? `不喜欢${current.name}的卡片` : "不喜欢这张卡片"}
              disabled={!current || (current ? dislikingIds.has(current.id) || applyingIds.has(current.id) : false)}
              onClick={() => current && dislike.mutate(current.id)}
              className="btn-hand bg-[var(--surface)] text-[var(--stamp)] px-3.5 py-3 text-base whitespace-nowrap shrink-0 inline-flex items-center gap-1.5">
              <ThumbsDown size={18} />
              {current && dislikingIds.has(current.id) ? "移走中…" : "不喜欢"}
            </button>
            <button type="button"
              aria-label={current ? `申请加${current.name}为好友` : "申请加为好友"}
              disabled={!current || (current ? applyingIds.has(current.id) || dislikingIds.has(current.id) : false)}
              onClick={() => current && apply.mutate(current.id)}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-4 py-3 text-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1.5">
              <UserPlus size={20} />
              {current && applyingIds.has(current.id) ? "申请中…" : "加为好友"}
            </button>
            <button type="button" aria-label="下一张" data-sfx="none" onClick={() => cycle(1)}
              className="btn-hand bg-[var(--surface)] w-11 h-11 shrink-0 flex items-center justify-center"><ChevronRight size={22} /></button>
          </div>
          <p className="text-center text-xs text-[var(--dim)] mt-3">
            第 {safeIndex + 1} / {pool.length} 张
          </p>
        </>
      )}

      <div className="mt-6">
        <ApplicationsStrip applications={home.applications} onChat={onChat} />
      </div>
    </div>
  );
}

/* ---------------- chat ---------------- */

type PreparedMedia = {
  mediaType: "image" | "video";
  dataBase64: string;
  mimeType: string;
  posterBase64?: string;
};

/** Downscale an image (or video frame) to a JPEG data payload. */
function canvasJpeg(source: CanvasImageSource, w: number, h: number, maxSide: number): string {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx2d = canvas.getContext("2d");
  if (!ctx2d) throw new Error("canvas unavailable");
  ctx2d.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1] ?? "";
}

async function prepareMediaFile(file: File): Promise<PreparedMedia> {
  if (file.type.startsWith("image/")) {
    if (file.size > 20 * 1024 * 1024) throw new Error("图片太大了，换一张小一点的吧");
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) throw new Error("这张图片打不开，换一张试试");
    const posterBase64 = canvasJpeg(bitmap, bitmap.width, bitmap.height, 900);
    if (file.type === "image/gif") {
      // Keep the animation; the poster frame lets the friend "see" it.
      const { dataBase64 } = await fileToBase64(file);
      return { mediaType: "image", dataBase64, mimeType: "image/gif", posterBase64 };
    }
    return {
      mediaType: "image",
      dataBase64: canvasJpeg(bitmap, bitmap.width, bitmap.height, 1600),
      mimeType: "image/jpeg",
    };
  }
  if (file.type.startsWith("video/")) {
    if (file.size > 30 * 1024 * 1024) throw new Error("视频太大了（30MB 以内），截短一点再发吧");
    if (!["video/mp4", "video/webm", "video/quicktime"].includes(file.type)) {
      throw new Error("这段视频格式不支持，换一段试试");
    }
    const { dataBase64 } = await fileToBase64(file);
    // Poster frame: shown in the bubble and seen by the friend.
    const posterBase64 = await new Promise<string | undefined>((resolve) => {
      const video = document.createElement("video");
      const url = URL.createObjectURL(file);
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      const done = (v: string | undefined) => { URL.revokeObjectURL(url); resolve(v); };
      video.onloadeddata = () => { video.currentTime = Math.min(0.5, (video.duration || 1) / 2); };
      video.onseeked = () => {
        try { done(canvasJpeg(video, video.videoWidth, video.videoHeight, 900)); }
        catch { done(undefined); }
      };
      video.onerror = () => done(undefined);
      window.setTimeout(() => done(undefined), 6000);
      video.src = url;
    });
    return { mediaType: "video", dataBase64, mimeType: file.type, posterBase64 };
  }
  throw new Error("只能发送图片或视频哦");
}

type ChatMessage = ApiResponse<typeof api, "getChat">["messages"][number];

/** Small speaker glyph for voice bubbles: two soft arcs that pulse
    outward while playing. Mirrored for own messages, like the
    speaker sits at the bubble's outer edge. */
function VoiceIcon({ playing, flipped }: { playing: boolean; flipped: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden
      className={`relative shrink-0 ${flipped ? "-scale-x-100" : ""}`}>
      <path d="M4 9.5v5h3.2L12 18.6V5.4L7.2 9.5H4Z" fill="currentColor" />
      <path className={`voice-arc ${playing ? "is-playing" : ""}`}
        d="M15 9.2a4 4 0 0 1 0 5.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path className={`voice-arc voice-arc-2 ${playing ? "is-playing" : ""}`}
        d="M17.6 6.8a7.4 7.4 0 0 1 0 10.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

/** Voice message bubble, same height as a single-line text bubble:
    speaker glyph + duration, the whole bubble taps to play/pause,
    a soft wash shows progress, and a tiny "文" button beside it
    unfolds the transcript. Character voices are synthesized in
    their fixed voice and stored, so history replays exactly. */
function VoiceBubble({ message, mine, friendName }: {
  message: ChatMessage; mine: boolean; friendName: string;
}) {
  const queryClient = useQueryClient();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(message.mediaDurationSec ?? 0);
  const [showText, setShowText] = useState(false);
  const retry = useMutation({
    mutationFn: () => api.retryVoice({ messageId: message.id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["chat"] }),
  });
  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) { audio.pause(); return; }
    document.querySelectorAll("audio").forEach((a) => {
      if (a !== audio) a.pause();
    });
    void audio.play().catch(() => setPlaying(false));
  };
  if (message.mediaStatus === "pending") {
    return (
      <div className="paper-card rounded-2xl rounded-bl-md h-11 px-3.5 flex items-center gap-2 text-[var(--dim)]"
        role="status" aria-label={`${friendName}正在发送语音`}>
        <Volume2 size={18} className="wiggle" />
        <span className="text-sm font-hand">正在发送语音…</span>
        <span className="flex gap-1">
          <i className="typing-dot w-1.5 h-1.5 rounded-full bg-current inline-block" />
          <i className="typing-dot w-1.5 h-1.5 rounded-full bg-current inline-block" />
          <i className="typing-dot w-1.5 h-1.5 rounded-full bg-current inline-block" />
        </span>
      </div>
    );
  }
  if (message.mediaStatus === "failed" || !message.mediaUrl) {
    return (
      <div className={`w-fit rounded-2xl px-3.5 py-2.5 max-w-[80%] md:max-w-[68%] shadow-sm ${
        mine ? "bg-[var(--accent)] text-[var(--on-accent)] rounded-br-md" : "paper-card rounded-bl-md"}`}>
        <p className="text-[15px] leading-relaxed break-words">
          {message.text || message.mediaDesc || "（语音）"}
        </p>
        {!mine && <TranslationToggle translation={message.translationZh} />}
        {!mine && (
          <button type="button" onClick={() => retry.mutate()} disabled={retry.isPending}
            aria-label="重新发送这条语音"
            className="mt-2 inline-flex items-center gap-1 rounded-full border border-current/40 px-2.5 py-1 text-xs opacity-80">
            <RotateCcw size={12} />{retry.isPending ? "重发中…" : "语音没发出去，点这里让TA重发"}
          </button>
        )}
      </div>
    );
  }
  const transcript = message.text || message.mediaDesc;
  const width = Math.min(196, 96 + duration * 6);
  const playedPct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
  return (
    // w-fit capped at 80%/68% of the full-width row: the transcript
    // below can widen this box past the voice bar's fixed width, so a
    // short/medium transcript stays on one line instead of wrapping
    // at the bar's width.
    <div className={`w-fit max-w-[80%] md:max-w-[68%] flex flex-col ${mine ? "items-end" : "items-start"}`}>
      <div className={`flex items-center gap-1.5 ${mine ? "flex-row-reverse" : ""}`}>
        <button type="button" onClick={toggle} aria-pressed={playing}
          aria-label={playing ? "暂停语音" : `播放${mine ? "我" : friendName}的语音`}
          className={`relative overflow-hidden flex h-11 items-center justify-between gap-2 px-3.5 shadow-sm cursor-pointer select-none transition-transform active:scale-[0.98] ${
            mine
              ? "bg-[var(--accent)] text-[var(--on-accent)] rounded-2xl rounded-br-md -rotate-[0.3deg] flex-row-reverse"
              : "paper-card rounded-2xl rounded-bl-md rotate-[0.3deg]"}`}
          style={{ width }}>
          <span aria-hidden
            className={`absolute inset-y-0 bg-current opacity-10 transition-[width] duration-200 ${mine ? "right-0" : "left-0"}`}
            style={{ width: `${playedPct}%` }} />
          <VoiceIcon playing={playing} flipped={mine} />
          <span className="relative text-[15px] leading-none tabular-nums">
            {Math.max(1, Math.round(duration))}″
          </span>
        </button>
        {transcript && (
          <button type="button" onClick={() => setShowText((v) => !v)}
            aria-expanded={showText}
            aria-label={showText ? "收起文字" : "转文字"}
            title={showText ? "收起文字" : "转文字"}
            className={`shrink-0 w-7 h-7 rounded-full border border-dashed bg-[var(--surface)] font-hand text-[12px] leading-none flex items-center justify-center transition-colors ${
              showText
                ? "border-[var(--accent)] text-[var(--accent-deep)]"
                : "border-[var(--border)] text-[var(--dim)]"}`}>
            文
          </button>
        )}
      </div>
      <audio ref={audioRef} src={message.mediaUrl} preload="metadata" className="hidden"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setProgress(0); }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime)} />
      {showText && transcript && (
        <div className="w-fit max-w-full mt-1.5 text-sm leading-relaxed break-words rounded-xl border border-dashed border-[var(--border)] px-3 py-2 bg-[var(--surface2)]">
          <p>{transcript}</p>
          {message.translationZh && message.translationZh !== transcript && (
            <p className="mt-1.5 pt-1.5 border-t border-dashed border-[var(--border)] text-[var(--dim)]">
              {message.translationZh}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ChatPage({ friend, onClose, onOpenProfile, restore, onRestored, toast }: {
  friend: Friend;
  onClose: () => void;
  toast: (msg: string) => void;
  onOpenProfile: (scrollTop: number, draft: string) => void;
  restore: { scrollTop: number; draft: string } | null;
  onRestored: () => void;
}) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  const [text, setText] = useState(restore?.draft ?? "");
  // Own messages show the instant they are sent and stay until the
  // stored copy lands; sending never locks the composer, so several
  // can be in flight while the friend thinks/types/replies.
  const [pendingMine, setPendingMine] = useState<Array<{ id: number; text: string; baseline: number; seq: number }>>([]);
  const [pendingMedia, setPendingMedia] = useState<Array<{ id: number; previewUrl: string; mediaType: "image" | "video"; caption: string; baseline: number; seq: number }>>([]);
  // Picked photo/video waiting in the preview dialog: nothing is
  // sent (or stored) until the user taps 发送 there; cancelling
  // leaves no trace. The caption typed in the dialog travels with
  // the media as its text.
  const [mediaDraft, setMediaDraft] = useState<{ file: File; previewUrl: string; mediaType: "image" | "video" } | null>(null);
  const [mediaCaption, setMediaCaption] = useState("");
  const sendsInFlightRef = useRef(0);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);
  const nearBottomRef = useRef(true);
  const initialMaxIdRef = useRef<number | null>(null);
  const openProfile = () => onOpenProfile(scrollRef.current?.scrollTop ?? 0, text);
  const avatarButton = (size: number) => (
    <button type="button" aria-label={`查看${friend.name}的主页`} title={`查看${friend.name}的主页`}
      onClick={openProfile}
      className="shrink-0 rounded-full cursor-pointer transition-transform hover:scale-105 active:scale-95 hover:ring-2 hover:ring-[var(--accent)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
      <Avatar friend={friend} size={size} />
    </button>
  );
  const chat = useQuery({
    queryKey: ["chat", friend.id],
    // Only mark read when actually looking at the bottom: polling
    // while scrolled up in history must not clear the unread badge
    // for messages the user has not seen yet.
    queryFn: () => api.getChat({
      characterId: friend.id, markRead: nearBottomRef.current,
    }),
    // Poll while the friend is typing / bubbles are landing one by
    // one, while our own sends are in flight, while a video/voice
    // is still being generated, or while a delayed reply is due soon.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.typing || sendsInFlightRef.current > 0) return 750;
      if (data?.messages.some((m) => m.mediaStatus === "pending")) return 4000;
      if (data?.replyDueAt
        && new Date(data.replyDueAt).getTime() - Date.now() < 90_000) return 5000;
      return false;
    },
  });
  const messages = chat.data?.messages ?? [];
  if (initialMaxIdRef.current === null && chat.data) {
    initialMaxIdRef.current = messages.reduce((max, m) => Math.max(max, m.id), 0);
  }
  // "正在输入" only while the friend is genuinely generating/typing.
  // If they are asleep or busy the reply simply comes later, with no
  // system narration explaining their state.
  const friendTyping = chat.data?.typing ?? false;
  const trackSend = async (run: () => Promise<void>) => {
    sendsInFlightRef.current += 1;
    try {
      await run();
    } finally {
      sendsInFlightRef.current -= 1;
      queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    }
  };
  const submitText = (t: string, clearDraft = true) => {
    const trimmed = t.trim();
    if (!trimmed) { toast("先写点什么吧"); return; }
    playSound("send");
    if (clearDraft) setText("");
    const pendingId = Date.now() + Math.random();
    const baseline = messages.filter((m) => m.role === "user" && m.text === trimmed).length;
    setPendingMine((prev) => [...prev, {
      id: pendingId, text: trimmed, baseline,
      seq: prev.filter((p) => p.text === trimmed).length,
    }]);
    nearBottomRef.current = true; // own message: follow to the bottom
    void trackSend(async () => {
      try {
        const result = await api.sendChat({ characterId: friend.id, text: trimmed });
        await queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
        await queryClient.invalidateQueries({ queryKey: ["home"] });
        // Rejected/blocked show in-thread (refused mark, blocked
        // banner); a delayed reply needs no explanation at all.
        if (result.failed) toast("消息没发出去，稍后会自动重发");
      } catch {
        toast("消息没发出去，检查一下再重发");
        await queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      } finally {
        setPendingMine((prev) => prev.filter((p) => p.id !== pendingId));
      }
    });
  };
  // Choosing a file only opens the preview dialog — validate the
  // obvious problems up front so the dialog never opens for a file
  // that cannot be sent.
  const onPickFile = (file: File | undefined, keepCaption = false) => {
    if (!file) return;
    const isImage = file.type.startsWith("image/");
    const isVideo = file.type.startsWith("video/");
    if (!isImage && !isVideo) { toast("只能发送图片或视频哦"); return; }
    if (isImage && file.size > 20 * 1024 * 1024) { toast("图片太大了，换一张小一点的吧"); return; }
    if (isVideo && file.size > 30 * 1024 * 1024) { toast("视频太大了（30MB 以内），截短一点再发吧"); return; }
    if (isVideo && !["video/mp4", "video/webm", "video/quicktime"].includes(file.type)) {
      toast("这段视频格式不支持，换一段试试");
      return;
    }
    // The preview dialog appears with a soft pop.
    playSound("pop");
    // Pasting a new photo into the caption box swaps the preview
    // and keeps the words already written for it.
    if (keepCaption && mediaDraft) URL.revokeObjectURL(mediaDraft.previewUrl);
    setMediaDraft({
      file,
      previewUrl: URL.createObjectURL(file),
      mediaType: isVideo ? "video" : "image",
    });
    // Words already typed in the composer become the caption draft;
    // they stay in the composer too if the dialog is cancelled.
    if (!keepCaption) setMediaCaption(text);
  };
  const cancelMediaDraft = () => {
    playSound("close");
    if (mediaDraft) URL.revokeObjectURL(mediaDraft.previewUrl);
    setMediaDraft(null);
    setMediaCaption("");
  };
  // Escape closes the preview dialog like 取消 does.
  useEffect(() => {
    if (!mediaDraft) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelMediaDraft(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mediaDraft]); // eslint-disable-line react-hooks/exhaustive-deps
  const confirmSendMedia = () => {
    if (!mediaDraft) return;
    playSound("imageSend");
    const { file, previewUrl, mediaType } = mediaDraft;
    const caption = mediaCaption.trim();
    // The caption came from the composer: clear it there so the same
    // words are not left behind as an unsent draft.
    if (caption && caption === text.trim()) setText("");
    setMediaDraft(null);
    setMediaCaption("");
    const pendingId = Date.now() + Math.random();
    const baseline = messages.filter((m) => m.role === "user" && m.mediaType === mediaType).length;
    setPendingMedia((prev) => [...prev, {
      id: pendingId, previewUrl, mediaType, caption, baseline,
      seq: prev.filter((p) => p.mediaType === mediaType).length,
    }]);
    nearBottomRef.current = true;
    void trackSend(async () => {
      try {
        const prepared = await prepareMediaFile(file);
        const result = await api.sendUserMedia({ characterId: friend.id, ...prepared, caption: caption || undefined });
        await queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
        void result; // refused mark shows in-thread; delayed needs no note
      } catch (e) {
        toast(e instanceof Error && /太大|格式|打不开|只能/.test(e.message)
          ? e.message : "没发出去，检查一下再试一次");
      } finally {
        setPendingMedia((prev) => prev.filter((p) => p.id !== pendingId));
        URL.revokeObjectURL(previewUrl);
      }
    });
  };
  /* ---- voice recording: hold to talk, slide up to cancel;
     a quick click toggles start/stop for desktop. Speech
     recognition (when the browser offers it) transcribes live so
     the friend can understand the content. ---- */
  const [voiceMode, setVoiceMode] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const [recordCancel, setRecordCancel] = useState(false);
  const [pendingVoice, setPendingVoice] = useState(false);
  const recorderRef = useRef<{
    recorder: MediaRecorder; chunks: Blob[]; startedAt: number;
    stream: MediaStream; recognition: { stop: () => void } | null;
    transcript: string; cancelled: boolean; pressAt: number; toggled: boolean;
  } | null>(null);
  const recordTimerRef = useRef<number | undefined>(undefined);

  const stopRecording = (send: boolean) => {
    const rec = recorderRef.current;
    if (!rec) return;
    playSound(send ? "voiceStop" : "voiceCancel");
    rec.cancelled = !send;
    window.clearInterval(recordTimerRef.current);
    try { rec.recognition?.stop(); } catch { /* already stopped */ }
    if (rec.recorder.state !== "inactive") rec.recorder.stop();
    setRecording(false);
    setRecordCancel(false);
  };

  const startRecording = async (pressAt: number) => {
    if (recorderRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      toast("这个浏览器不支持录音，先打字聊吧");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast("麦克风没开成，检查一下权限，或者先打字聊吧");
      return;
    }
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]
      .find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const rec = {
      recorder, chunks: [] as Blob[], startedAt: Date.now(), stream,
      recognition: null as { stop: () => void } | null,
      transcript: "", cancelled: false, pressAt, toggled: false,
    };
    recorderRef.current = rec;
    recorder.ondataavailable = (e) => { if (e.data.size > 0) rec.chunks.push(e.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      recorderRef.current = null;
      const durationSec = (Date.now() - rec.startedAt) / 1000;
      if (rec.cancelled) return; // cancelling needs no announcement
      if (durationSec < 0.8) { toast("说话时间太短啦，按住多说一会儿"); return; }
      const blob = new Blob(rec.chunks, { type: recorder.mimeType || "audio/webm" });
      void (async () => {
        setPendingVoice(true);
        nearBottomRef.current = true;
        await trackSend(async () => {
          try {
            const { dataBase64, mimeType: fileMime } = await fileToBase64(
              new File([blob], "voice", { type: blob.type }));
            const result = await api.sendUserVoice({
              characterId: friend.id, dataBase64,
              mimeType: fileMime || blob.type,
              durationSec: Math.round(durationSec * 10) / 10,
              transcript: rec.transcript.trim() || undefined,
            });
            await queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
            void result; // refused mark shows in-thread; delayed needs no note
            if (!rec.transcript.trim()) {
              toast("语音发过去了（这个浏览器没法转文字，TA可能听不太清）");
            }
          } catch {
            toast("语音没发出去，检查一下再试一次");
          } finally {
            setPendingVoice(false);
          }
        });
      })();
    };
    // Live transcription so the friend understands the content.
    const Recognition = (window as unknown as {
      SpeechRecognition?: new () => {
        lang: string; continuous: boolean; interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null; stop: () => void; start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string; continuous: boolean; interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null; stop: () => void; start: () => void;
      };
    }).SpeechRecognition ?? (window as unknown as {
      webkitSpeechRecognition?: new () => {
        lang: string; continuous: boolean; interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null; stop: () => void; start: () => void;
      };
    }).webkitSpeechRecognition;
    if (Recognition) {
      try {
        const recognition = new Recognition();
        recognition.lang = "zh-CN";
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.onresult = (e) => {
          let text = "";
          for (let i = 0; i < e.results.length; i++) {
            text += e.results[i]?.[0]?.transcript ?? "";
          }
          rec.transcript = text;
        };
        recognition.onerror = () => undefined;
        recognition.start();
        rec.recognition = recognition;
      } catch { /* transcription unavailable: voice still sends */ }
    }
    recorder.start();
    playSound("voiceStart");
    setRecording(true);
    setRecordSecs(0);
    recordTimerRef.current = window.setInterval(() => {
      const secs = (Date.now() - rec.startedAt) / 1000;
      setRecordSecs(secs);
      if (secs >= 60) stopRecording(true);
    }, 200);
  };

  // getChat marks this thread read on the server; refresh home data so
  // the friend's unread badge and the nav total clear immediately and
  // stay cleared when returning to the message list.
  useEffect(() => {
    if (chat.data) queryClient.invalidateQueries({ queryKey: ["home"] });
  }, [chat.data, queryClient]);
  // Track whether the user is reading history up-scroll: new bubbles
  // then do not yank the list back down.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
      const wasNear = nearBottomRef.current;
      nearBottomRef.current = near;
      if (near) {
        setHasNewBelow(false);
        // Now actually looking at the newest messages: mark read.
        if (!wasNear) queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      }
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  const prevCountsRef = useRef({ messages: 0, pending: 0 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Returning from the friend's profile: put the message list back
    // exactly where it was instead of jumping to the bottom.
    if (restore && !restoredRef.current) {
      if (chat.isPending) return;
      el.scrollTop = restore.scrollTop;
      nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
      restoredRef.current = true;
      onRestored();
      prevCountsRef.current = { messages: messages.length, pending: pendingMine.length + pendingMedia.length };
      return;
    }
    const grew = messages.length > prevCountsRef.current.messages
      || pendingMine.length + pendingMedia.length > prevCountsRef.current.pending;
    const firstLoad = prevCountsRef.current.messages === 0 && messages.length > 0;
    prevCountsRef.current = { messages: messages.length, pending: pendingMine.length + pendingMedia.length };
    if (nearBottomRef.current) {
      // First populate lands straight at the bottom; later bubbles
      // glide in.
      el.scrollTo({ top: el.scrollHeight, behavior: firstLoad ? "auto" : "smooth" });
    } else if (grew) {
      setHasNewBelow(true);
    }
  }, [messages.length, pendingMine.length, pendingMedia.length, friendTyping,
    messages.map((m) => m.mediaStatus).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  // A new bubble landing while the user reads history above gets a
  // quiet receive note; at the bottom they see it arrive, so the
  // chat stays silent (the global notify covers other chats).
  const seenCharMaxRef = useRef<number | null>(null);
  useEffect(() => {
    if (!chat.data) return;
    const maxChar = messages
      .filter((m) => m.role === "character")
      .reduce((max, m) => Math.max(max, m.id), 0);
    if (seenCharMaxRef.current === null) {
      seenCharMaxRef.current = maxChar;
      return;
    }
    if (maxChar > seenCharMaxRef.current) {
      seenCharMaxRef.current = maxChar;
      if (!nearBottomRef.current) playSound("receive");
    }
  }, [messages, chat.data]);

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = true;
    setHasNewBelow(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  // Composer grows upward with multiline drafts (capped, then it
  // scrolls internally). The message list is flex-1, so it shrinks
  // instead of being covered; if we were pinned to the bottom, stay
  // pinned so the last message remains visible above the composer.
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    const list = scrollRef.current;
    // Measure before resizing: was the reader at the bottom?
    const wasAtBottom = !!list
      && list.scrollHeight - list.scrollTop - list.clientHeight < 140;
    el.style.height = "auto";
    // Empty composer stays single-line: the placeholder alone would
    // wrap on narrow screens and inflate scrollHeight.
    const next = text.length === 0 ? 48 : Math.min(el.scrollHeight, 132);
    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > 132 ? "auto" : "hidden";
    if (list && wasAtBottom) list.scrollTop = list.scrollHeight;
  }, [text, voiceMode]);
  const chatGallery: LightboxItem[] = messages
    .filter((m) => (m.mediaType === "image" || m.mediaType === "video")
      && m.mediaStatus === "ready" && m.mediaUrl)
    .map((m) => {
      const isVideo = m.mediaType === "video";
      const who = m.role === "user" ? "我" : friend.name;
      return {
        id: m.id, src: m.mediaUrl!,
        kind: isVideo ? "video" as const : "image" as const,
        poster: m.mediaPosterUrl,
        alt: `${who}发的${isVideo ? "视频" : "照片"}`,
        caption: m.text || m.mediaDesc || `${who}发的${isVideo ? "视频" : "照片"}`,
        anchor: `message-${m.id}`,
        saveName: photoSaveBase(who, m.createdAt),
      };
    });
  const visiblePendingMine = pendingMine.filter((p) =>
    messages.filter((m) => m.role === "user" && m.text === p.text).length <= p.baseline + p.seq);
  const visiblePendingMedia = pendingMedia.filter((p) =>
    messages.filter((m) => m.role === "user" && m.mediaType === p.mediaType).length <= p.baseline + p.seq);
  const askedForMedia = pendingMine.some((p) => /照片|图片|自拍|视频|发.*图|看看你/.test(p.text));
  const openers = [
    "你好呀，刚加上好友，我来打个招呼",
    `看到你在${friend.city}，那边最近怎么样？`,
    ...(friend.tags[0] ? [`你也喜欢${friend.tags[0]}？`] : []),
  ];

  return (
    // Full-height column inside the app shell: header pinned top,
    // message list flexes and scrolls in the middle (the only
    // scroller on this page), composer pinned to the bottom.
    // No pb-safe here: the space root already pads its bottom by
    // the host tab bar height (which iPhone also reports as the
    // bottom safe-area inset), so pb-safe would reserve that bar
    // a second time and leave an empty band under the composer.
    <div className="page-in relative flex flex-col h-full min-h-0">
      <div className="flex items-center gap-3 pt-4 px-1 pb-3 shrink-0">
        <button type="button" aria-label="返回" onClick={onClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center shrink-0"><ChevronLeft size={20} /></button>
        {avatarButton(44)}
        <div className="min-w-0 flex-1">
          <div className="font-hand text-xl leading-tight truncate">{friend.name}</div>
          <div className="text-xs text-[var(--dim)] truncate">
            {friend.city} · {friend.occupation}
            {friend.language.chineseLevel !== "native"
              ? ` · ${friend.language.chineseLevel === "native_first" ? `主要说${friend.language.nativeLanguage}` : `${friend.language.nativeLanguage} · ${friend.language.levelLabel}`}`
              : friend.signature ? ` · ${friend.signature}` : ""}
          </div>
        </div>
        <RelationshipSticker
          friend={{ relationship: chat.data?.relationship ?? friend.relationship, blocked: chat.data?.blocked ?? friend.blocked }}
          className="rotate-2 shrink-0" />
        <span className="sticker bg-[var(--surface2)] font-hand -rotate-2 shrink-0">{friend.age}岁</span>
      </div>
      <div className="stitch shrink-0" />
      {(chat.data?.blocked ?? friend.blocked) && (
        <div role="status" className="mx-1 mt-3 paper-card relative px-4 py-3 flex items-center gap-3 shrink-0">
          <Ban size={20} className="text-[var(--stamp)] shrink-0" />
          <p className="text-sm flex-1 leading-relaxed">
            {friend.name}已将你拉黑，消息会被拒收，也看不到TA的朋友圈。
          </p>
          <button type="button" onClick={openProfile}
            className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-3.5 py-1.5 text-sm shrink-0">
            申请重新添加
          </button>
        </div>
      )}

      <ScrollFade axis="y" fade={false} ref={scrollRef} className="flex-1 min-h-0"
        innerClassName="chat-scroll h-full overflow-x-hidden overscroll-contain py-4 px-1 space-y-3">
        {chat.isPending && <p className="text-center text-sm text-[var(--dim)] font-hand">翻开和{friend.name}的聊天记录…</p>}
        {chat.error && (
          <div className="text-center">
            <p className="text-sm text-[var(--stamp)]">聊天记录没打开</p>
            <button type="button" onClick={() => chat.refetch()} className="btn-hand bg-[var(--surface)] px-4 py-1.5 mt-2 text-sm">重试</button>
          </div>
        )}
        {!chat.isPending && !chat.error && messages.length === 0 && pendingMine.length === 0 && (
          <div className="paper-card relative mx-2 mt-6 p-5 text-center">
            <Washi seed={friend.id} className="-top-2.5 left-1/2 -translate-x-1/2" rotate={-2} />
            <div className="flex justify-center">{avatarButton(56)}</div>
            <p className="font-hand text-xl mt-3">你们刚加上好友，还没聊过</p>
            <p className="text-sm text-[var(--dim)] mt-1.5 leading-relaxed">
              {friend.name}在{friend.city}做{friend.occupation}。打个招呼，慢慢认识吧。
            </p>
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              {openers.map((opener) => (
                <button key={opener} type="button" data-sfx="none"
                  onClick={() => submitText(opener, false)}
                  className="btn-hand bg-[var(--surface2)] px-3.5 py-1.5 text-sm">
                  {opener}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => {
          const mine = m.role === "user";
          const prev = messages[i - 1];
          const showTime = !prev || new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 30 * 60000;
          // w-fit + a flex-1 column: the bubble grows with its content
          // (short messages stay on one line) and only wraps past the
          // max width. The row wrapping the bubble MUST be full width:
          // a % max-width inside a shrink-to-fit parent resolves
          // against the shrunken wrapper, which shrinks to the bubble,
          // which caps at 80% of that… collapsing short messages into
          // a narrow strip that wraps mid-sentence. Full-width row =>
          // the % resolves against the definite column width.
          const bubble = `w-fit max-w-[80%] md:max-w-[68%] px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-sm ${
            mine
              ? "bg-[var(--accent)] text-[var(--on-accent)] rounded-2xl rounded-br-md -rotate-[0.3deg]"
              : "paper-card rounded-2xl rounded-bl-md rotate-[0.3deg]"
          }`;
          const isNew = initialMaxIdRef.current !== null && m.id > initialMaxIdRef.current;
          return (
            <div key={m.id} className={isNew ? "msg-in" : undefined}>
              {showTime && <div className="text-center text-[11px] text-[var(--dim)] my-2 font-latin text-sm">{dayLabel(m.createdAt)}</div>}
              <div className={`flex items-end gap-2 ${mine ? "flex-row-reverse" : ""}`}>
                {!mine && avatarButton(30)}
                <div className={`flex min-w-0 flex-1 flex-col gap-1.5 ${mine ? "items-end" : "items-start"}`}>
                  {m.mediaType === "voice" && (
                    <div className={`flex w-full items-center gap-1.5 ${mine ? "justify-end" : "justify-start"}`}>
                      {m.rejected && (
                        <span aria-label="消息被拒收" title="消息已发出，但被对方拒收了"
                          className="w-5 h-5 rounded-full bg-[var(--stamp)] text-white flex items-center justify-center text-xs font-bold shrink-0">!</span>
                      )}
                      <VoiceBubble message={m} mine={mine} friendName={friend.name} />
                    </div>
                  )}
                  {m.mediaType === "image" && m.mediaStatus === "ready" && m.mediaUrl && (
                    <button type="button" aria-label={mine ? "查看我发的照片大图" : `查看${friend.name}发的照片大图`}
                      data-lightbox-anchor={`message-${m.id}`}
                      className="relative block cursor-zoom-in"
                      onClick={() => lightbox.open(chatGallery, Math.max(0, chatGallery.findIndex((g) => g.id === m.id)))}>
                      <img src={m.mediaUrl} alt={m.mediaDesc || (mine ? "我发的照片" : `${friend.name}发的照片`)}
                        loading="lazy"
                        onLoad={() => {
                          // A photo finishing loading grows the list;
                          // stay glued to the bottom if we were there.
                          const el = scrollRef.current;
                          if (el && nearBottomRef.current) el.scrollTop = el.scrollHeight;
                        }}
                        className="w-[240px] max-w-[68vw] max-h-[320px] object-cover rounded-2xl border-2 border-[var(--surface)] shadow-md" />
                      <ZoomBadge />
                    </button>
                  )}
                  {m.mediaType === "video" && m.mediaStatus === "ready" && m.mediaUrl && (
                    <VideoPlayer src={m.mediaUrl} poster={m.mediaPosterUrl}
                      label={mine ? "我发的视频" : `${friend.name}发的视频`}
                      saveName={photoSaveBase(mine ? "我" : friend.name, m.createdAt)}
                      maxWidth={260} maxHeight={380} widthCap="68vw"
                      anchor={`message-${m.id}`}
                      frameClassName="rounded-2xl border-2 border-[var(--surface)] shadow-md"
                      toast={toast}
                      onFullscreen={() => lightbox.open(chatGallery,
                        Math.max(0, chatGallery.findIndex((g) => g.id === m.id)))} />
                  )}
                  {m.mediaType && m.mediaStatus === "pending" && (
                    <div className="w-[220px] max-w-[68vw] h-[150px] rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)] flex flex-col items-center justify-center gap-2 text-[var(--dim)]"
                      role="status" aria-label={m.mediaType === "video" ? "正在发送视频" : "正在发送照片"}>
                      {m.mediaType === "video" ? <Clapperboard size={28} className="wiggle" /> : <Camera size={28} className="wiggle" />}
                      <span className="text-sm font-hand">
                        {mine ? "发送中…" : m.mediaType === "video" ? "正在发送视频…" : "正在发送照片…"}
                      </span>
                      <span className="flex gap-1">
                        <i className="typing-dot w-1.5 h-1.5 rounded-full bg-current inline-block" />
                        <i className="typing-dot w-1.5 h-1.5 rounded-full bg-current inline-block" />
                        <i className="typing-dot w-1.5 h-1.5 rounded-full bg-current inline-block" />
                      </span>
                    </div>
                  )}
                  {m.mediaType && m.mediaStatus === "failed" && (
                    <div className="w-[220px] max-w-[68vw] rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)] px-4 py-5 text-center text-[var(--dim)]">
                      {m.mediaType === "video" ? <Clapperboard size={24} className="mx-auto" /> : <Camera size={24} className="mx-auto" />}
                      <p className="text-sm font-hand mt-2">{m.mediaType === "video" ? "视频没发出去" : "照片没发出去"}</p>
                    </div>
                  )}
                  {m.text && m.mediaType !== "voice" && (
                    <div className={`flex w-full items-center gap-1.5 ${mine ? "justify-end" : "justify-start"}`}>
                      {m.rejected && (
                        <span aria-label="消息被拒收" title="消息已发出，但被对方拒收了"
                          className="w-5 h-5 rounded-full bg-[var(--stamp)] text-white flex items-center justify-center text-xs font-bold shrink-0">!</span>
                      )}
                      <div className={bubble}>{m.text}</div>
                    </div>
                  )}
                  {!mine && m.mediaType !== "voice" && (
                    <TranslationToggle translation={m.translationZh}
                      className="max-w-[80%] md:max-w-[68%]" />
                  )}
                  {m.rejected && (
                    <p className="text-[11px] text-[var(--dim)]">消息已发出，但被对方拒收了</p>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {visiblePendingMine.map((p) => (
          <div key={`pending-${p.id}`} className="msg-in flex items-end gap-2 flex-row-reverse">
            <div className="w-fit max-w-[80%] md:max-w-[68%] px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--accent)] text-[var(--on-accent)] rounded-2xl rounded-br-md opacity-70">{p.text}</div>
          </div>
        ))}
        {visiblePendingMedia.map((p) => (
          <div key={`pending-media-${p.id}`} className="msg-in flex items-end gap-2 flex-row-reverse">
            <div className="flex flex-col items-end gap-1.5">
              <div className="relative opacity-80">
                {p.mediaType === "video"
                  ? <video src={p.previewUrl} muted playsInline preload="metadata"
                      className="w-[260px] max-w-[68vw] max-h-[380px] rounded-2xl border-2 border-[var(--surface)] bg-black object-cover shadow-md" />
                  : <img src={p.previewUrl} alt="正在发送的照片"
                      className="w-[240px] max-w-[68vw] max-h-[320px] object-cover rounded-2xl border-2 border-[var(--surface)] shadow-md" />}
                <span className="absolute bottom-2 left-2 sticker bg-black/55 text-white font-hand">发送中…</span>
              </div>
              {p.caption && (
                <div className="w-fit max-w-[80%] md:max-w-[68%] px-3.5 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap break-words bg-[var(--accent)] text-[var(--on-accent)] rounded-2xl rounded-br-md opacity-70 shadow-sm">
                  {p.caption}
                </div>
              )}
            </div>
          </div>
        ))}
        {pendingVoice && (
          <div className="msg-in flex items-end gap-2 flex-row-reverse">
            <div className="rounded-2xl rounded-br-md h-11 px-3.5 bg-[var(--accent)] text-[var(--on-accent)] opacity-70 flex items-center gap-2"
              role="status" aria-label="语音发送中">
              <Volume2 size={18} className="wiggle" />
              <span className="text-sm font-hand">语音发送中…</span>
            </div>
          </div>
        )}
        {friendTyping && (
          <div className="msg-in flex items-end gap-2">
            {avatarButton(30)}
            <div className="paper-card rounded-2xl rounded-bl-md px-4 py-3 flex gap-1.5 items-center"
              role="status" aria-label={askedForMedia ? `${friend.name}正在发送照片` : `${friend.name}正在输入`}>
              <i className="typing-dot w-2 h-2 rounded-full bg-[var(--dim)] inline-block" />
              <i className="typing-dot w-2 h-2 rounded-full bg-[var(--dim)] inline-block" />
              <i className="typing-dot w-2 h-2 rounded-full bg-[var(--dim)] inline-block" />
              <span className="text-sm font-hand text-[var(--dim)] ml-1">
                {askedForMedia ? "正在发送照片…" : `${friend.name}正在输入…`}
              </span>
            </div>
          </div>
        )}
      </ScrollFade>

      {hasNewBelow && (
        <button type="button" onClick={scrollToBottom} aria-label="回到底部看新消息"
          className="btn-hand absolute bottom-20 right-4 z-20 bg-[var(--surface)] px-4 py-1.5 text-sm shadow-lg">
          有新消息 ↓
        </button>
      )}

      {recording && (
        <div role="status" aria-label="正在录音"
          className={`mx-1 mb-2 paper-card px-4 py-3 flex items-center gap-3 shrink-0 ${recordCancel ? "opacity-70" : ""}`}>
          <span className="relative flex w-3 h-3 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--stamp)] opacity-60" />
            <span className="relative inline-flex rounded-full w-3 h-3 bg-[var(--stamp)]" />
          </span>
          <span className="font-hand text-base flex-1">
            {recordCancel ? "松开手指，取消发送" : `正在录音 ${recordSecs.toFixed(0)}″…松开发送，上滑取消`}
          </span>
          <Volume2 size={20} className="text-[var(--accent)] wiggle" />
        </div>
      )}
      <form noValidate className="flex items-end gap-2 pt-1 pb-2 shrink-0"
        onPaste={(e) => {
          // Paste a photo/video straight into the composer: it
          // opens the same send-preview dialog as picking a file.
          const files = pastedFiles(e, ["image", "video"]);
          if (!files.length) return;
          e.preventDefault();
          if (files.length > 1) toast("一次发一张，先预览粘贴的第一张");
          onPickFile(files[0]);
        }}
        onSubmit={(e) => {
        e.preventDefault();
        if (!voiceMode) submitText(text);
      }}>
        <input ref={fileRef} type="file" accept="image/*,video/*" className="hidden"
          aria-label="选择要发送的图片或视频"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            void onPickFile(file);
          }} />
        <button type="button" aria-label="发送图片或视频" title="发送图片或视频"
          onClick={() => fileRef.current?.click()}
          className="btn-hand bg-[var(--surface)] w-11 h-11 flex items-center justify-center shrink-0 text-[var(--accent-deep)]">
          <ImagePlus size={20} />
        </button>
        <button type="button"
          aria-label={voiceMode ? "切换到打字输入" : "切换到语音输入"}
          aria-pressed={voiceMode}
          onClick={() => { if (recording) stopRecording(false); setVoiceMode((v) => !v); }}
          className={`btn-hand w-11 h-11 flex items-center justify-center shrink-0 ${voiceMode ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--accent-deep)]"}`}>
          {voiceMode ? <MessageCircle size={20} /> : <Mic size={20} />}
        </button>
        {voiceMode ? (
          <button type="button" data-sfx="none"
            aria-label={recording ? "松开发送语音" : "按住说话"}
            className={`btn-hand flex-1 py-2.5 font-hand text-lg select-none touch-none ${recording ? "bg-[var(--stamp)] text-white" : "bg-[var(--surface)]"}`}
            onPointerDown={(e) => {
              e.preventDefault();
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              if (recording && recorderRef.current?.toggled) {
                stopRecording(true);
                return;
              }
              void startRecording(Date.now());
            }}
            onPointerMove={(e) => {
              if (!recording) return;
              const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setRecordCancel(e.clientY < rect.top - 50);
            }}
            onPointerUp={() => {
              const rec = recorderRef.current;
              if (!rec) return;
              const heldMs = Date.now() - rec.pressAt;
              if (heldMs < 350 && !rec.toggled) {
                // Quick click on desktop: toggle mode, click again to send.
                rec.toggled = true;
                toast("录音中，再点一次发送，上滑或切换输入方式取消");
                return;
              }
              stopRecording(!recordCancel);
            }}
            onPointerCancel={() => stopRecording(false)}
            onContextMenu={(e) => e.preventDefault()}>
            {recording ? (recordCancel ? "松开取消" : "松开发送") : "按住说话"}
          </button>
        ) : (
          <>
            <textarea {...FIELDS.sendChat.text} ref={composerRef} rows={1}
              title="可以直接粘贴图片发送"
              aria-label={`给${friend.name}发消息`}
              value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Enter sends, Shift+Enter breaks the line; never
                // send while an IME composition is in progress.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submitText(text);
                }
              }}
              placeholder={`和${friend.name}聊点什么…`}
              className="flex-1 min-w-0 resize-none rounded-[22px] border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 leading-normal outline-none focus:border-[var(--accent)] placeholder:whitespace-nowrap placeholder:overflow-hidden placeholder:text-ellipsis" />
            <button type="submit" aria-label="发送消息" data-sfx="none"
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-5 py-2 inline-flex items-center gap-1.5 shrink-0">
              <Send size={16} />发送
            </button>
          </>
        )}
      </form>

      {mediaDraft && (
        <div role="dialog" aria-modal="true"
          aria-label={mediaDraft.mediaType === "video" ? `发送视频给${friend.name}` : `发送照片给${friend.name}`}
          className="fixed inset-0 z-[70] flex items-end justify-center px-3 pt-3 pb-safe-offset-4 sm:items-center">
          <button type="button" aria-label="取消发送" onClick={cancelMediaDraft}
            className="absolute inset-0 bg-black/45 backdrop-blur-[2px] cursor-default" />
          <div className="paper-card page-in relative w-full max-w-md max-h-[92dvh] overflow-y-auto p-4 pt-5">
            <Washi seed={friend.id + 3} className="-top-1 left-1/2 -translate-x-1/2" rotate={-2} />
            <h2 className="font-hand text-xl text-center">
              {mediaDraft.mediaType === "video" ? "发一段视频" : "发一张照片"}给{friend.name}
            </h2>
            <figure className={`polaroid mt-3 -rotate-[0.5deg] ${mediaDraft.mediaType === "video" ? "mx-auto w-fit max-w-full" : ""}`}>
              {mediaDraft.mediaType === "video" ? (
                <VideoPlayer src={mediaDraft.previewUrl} label="要发送的视频预览"
                  maxWidth={400} maxHeight={420} widthCap="calc(100vw - 72px)"
                  showDownload={false} frameClassName="rounded-[2px]"
                  toast={toast} />
              ) : (
                <img src={mediaDraft.previewUrl} alt="要发送的照片预览"
                  className="w-full max-h-[44dvh] rounded-[2px] bg-[var(--surface2)] object-contain" />
              )}
              <figcaption className="font-hand text-[#7a6a52] mt-1 h-5 text-center">
                给{friend.name}的{mediaDraft.mediaType === "video" ? "视频" : "照片"}
              </figcaption>
            </figure>
            <textarea {...FIELDS.sendUserMedia.caption} rows={2}
              aria-label={mediaDraft.mediaType === "video" ? "给视频配一句话" : "给照片配一句话"}
              value={mediaCaption} onChange={(e) => setMediaCaption(e.target.value)}
              title="粘贴图片可以换一张"
              onPaste={(e) => {
                const files = pastedFiles(e, ["image", "video"]);
                if (!files.length) return;
                e.preventDefault();
                if (files.length > 1) toast("一次发一张，先预览粘贴的第一张");
                onPickFile(files[0], true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  confirmSendMedia();
                }
              }}
              placeholder={mediaDraft.mediaType === "video"
                ? "给这段视频配句话…（不写也可以）"
                : "给这张照片配句话…（不写也可以）"}
              className="mt-3 w-full resize-none rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-2.5 leading-relaxed outline-none focus:border-[var(--accent)]" />
            <div className="mt-4 flex gap-3">
              <button type="button" onClick={cancelMediaDraft}
                className="btn-hand flex-1 bg-[var(--surface2)] py-2.5">
                取消
              </button>
              <button type="button" data-sfx="none" onClick={confirmSendMedia}
                aria-label={mediaDraft.mediaType === "video" ? "发送视频" : "发送照片"}
                className="btn-hand flex-[2] bg-[var(--accent)] text-[var(--on-accent)] py-2.5 inline-flex items-center justify-center gap-1.5">
                <Send size={16} />发送
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- profile ---------------- */

/** Manual affection/relationship editor, only rendered when the
    settings toggle is on (the server enforces it too). */
function AffectionEditor({ friend, toast }: { friend: Friend; toast: (m: string) => void }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(Math.round(friend.affection ?? 0));
  const [relationship, setRelationship] = useState<Relationship>(friend.relationship);
  useEffect(() => {
    setValue(Math.round(friend.affection ?? 0));
    setRelationship(friend.relationship);
  }, [friend.id, friend.affection, friend.relationship]);
  const stageFor = (v: number): Relationship =>
    v > 100 ? "bestie" : v >= 50 ? "friend" : v >= 10 ? "acquaintance" : "stranger";
  const pickRelationship = (r: Relationship) => {
    setRelationship(r);
    // Keep the number inside the chosen stage's band.
    const floor: Record<Relationship, number> = {
      stranger: 5, acquaintance: 20, friend: 60, bestie: 110,
      lover: Math.max(value, 80), ex: value > 0 ? value : 15,
      master_servant: Math.max(value, 80),
    };
    if (r === "lover" || r === "ex" || r === "master_servant"
      || stageFor(value) !== r) setValue(floor[r]);
  };
  const save = useMutation({
    mutationFn: () => api.adjustAffection({
      characterId: friend.id, affection: value, relationship,
    }),
    onSuccess: (r) => {
      playSound(r.blocked ? "rejected" : "success");
      queryClient.invalidateQueries({ queryKey: ["home"] });
      queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      toast(r.blocked
        ? `已保存：好感度 ${r.affection}，${friend.name}把你拉黑了`
        : `已保存：好感度 ${r.affection}，关系是${RELATIONSHIP_LABEL[r.relationship]}`);
    },
    onError: (e) => toast(e instanceof Error ? e.message : "保存没成功，再试一次"),
  });
  return (
    <section aria-label="手动调整好感度与关系" className="paper-card relative mt-6 p-5 pt-6">
      <Washi seed={friend.id + 5} className="-top-2.5 left-10" rotate={-4} />
      <h2 className="font-hand text-xl flex items-center gap-2">
        <Heart size={19} className="text-[var(--accent)]" />手动调整好感度 / 关系
      </h2>
      <p className="text-sm text-[var(--dim)] mt-1 leading-relaxed">
        当前好感度 {friend.affection ?? "—"} · {RELATIONSHIP_LABEL[friend.relationship]}
        {friend.blocked ? " · 已拉黑" : ""}。调到 0 会触发拉黑，从 0 调高会解除拉黑，立即影响聊天语气。
      </p>
      <div className="flex items-center gap-3 mt-4">
        <input type="range" min={0} max={150} step={1} value={Math.min(150, value)}
          aria-label="好感度数值"
          onChange={(e) => {
            const v = Number(e.target.value);
            setValue(v);
            if (relationship !== "lover" && relationship !== "ex"
              && relationship !== "master_servant") {
              setRelationship(stageFor(v));
            }
          }}
          className="flex-1 accent-[var(--accent)]" />
        <input {...FIELDS.adjustAffection.affection} type="number"
          aria-label="好感度数字输入" value={value}
          onChange={(e) => setValue(Math.max(0, Math.min(300, Number(e.target.value) || 0)))}
          className="w-20 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-3 py-1.5 text-center outline-none focus:border-[var(--accent)]" />
      </div>
      <div className="flex flex-wrap gap-2 mt-4" role="group" aria-label="关系类型">
        {(Object.keys(RELATIONSHIP_LABEL) as Relationship[]).map((r) => (
          <button key={r} type="button" aria-pressed={relationship === r}
            onClick={() => pickRelationship(r)}
            className={`btn-hand px-4 py-1.5 text-sm ${relationship === r ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)]"}`}>
            {RELATIONSHIP_LABEL[r]}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => save.mutate()} disabled={save.isPending}
        className="btn-hand bg-[var(--matcha)] text-white px-6 py-2 mt-4">
        {save.isPending ? "保存中…" : "保存调整"}
      </button>
      {friend.affectionHistory.length > 0 && (
        <div className="mt-4 border-t border-dashed border-[var(--border)] pt-3">
          <h3 className="font-hand text-base">好感度变化记录</h3>
          <ul className="mt-2 space-y-1.5 text-sm text-[var(--dim)]">
            {[...friend.affectionHistory].reverse().map((h, i) => (
              <li key={i} className="flex gap-2">
                <span className={`shrink-0 font-hand ${h.delta >= 0 ? "text-[var(--matcha)]" : "text-[var(--stamp)]"}`}>
                  {h.delta >= 0 ? "+" : ""}{h.delta} → {h.value}
                </span>
                <span className="min-w-0 break-words">{h.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Re-add request with a message, shown on a blocking friend's page. */
function ReaddForm({ home, friend, toast }: {
  home: Home; friend: Friend; toast: (m: string) => void;
}) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const pending = home.applications.find(
    (a) => a.kind === "readd" && a.characterId === friend.id && a.status === "pending");
  const send = useMutation({
    mutationFn: () => api.requestReadd({
      characterId: friend.id, message: message.trim() || undefined,
    }),
    onSuccess: () => {
      setMessage("");
      queryClient.invalidateQueries({ queryKey: ["home"] });
      toast(`申请和留言已经送到${friend.name}那里了，等TA考虑一下`);
    },
    onError: (e) => toast(e instanceof Error ? e.message : "申请没发出去，再试一次"),
  });
  return (
    <section aria-label="重新添加好友" className="paper-card relative mt-6 p-5 pt-6">
      <Washi seed={friend.id + 9} className="-top-2.5 right-10" rotate={4} />
      <h2 className="font-hand text-xl flex items-center gap-2">
        <UserPlus size={19} className="text-[var(--accent)]" />重新添加{friend.name}
      </h2>
      {pending ? (
        <p className="text-sm text-[var(--dim)] mt-2 leading-relaxed">
          申请已经送达，待对方考虑…{pending.message ? `你的留言：「${pending.message}」` : ""}
        </p>
      ) : (
        <>
          <p className="text-sm text-[var(--dim)] mt-1.5 leading-relaxed">
            附带一条留言一起发过去，留言一定能送到TA手里，是否通过由TA决定。
          </p>
          <form noValidate className="mt-3 space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (!message.trim()) { toast("先写一句留言吧"); return; }
            send.mutate();
          }}>
            <textarea {...FIELDS.requestReadd.message}
              aria-label={`给${friend.name}的留言`}
              value={message} onChange={(e) => setMessage(e.target.value)}
              placeholder="写点什么吧，比如道个歉，或者说清缘由…"
              rows={3}
              className="w-full rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3 outline-none focus:border-[var(--accent)] resize-none" />
            <button type="submit" disabled={send.isPending}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2.5 inline-flex items-center gap-2">
              <Send size={16} />{send.isPending ? "发送中…" : "发送申请"}
            </button>
          </form>
        </>
      )}
    </section>
  );
}

function ProfilePage({ home, friend, onClose, onChat, onOpenArchive, toast }: {
  home: Home; friend: Friend; onClose: () => void; onChat: (id: number) => void;
  onOpenArchive: (id: number) => void; toast: (m: string) => void;
}) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useMutation({
    mutationFn: () => api.deleteFriend({ characterId: friend.id }),
    onSuccess: () => {
      playSound("delete");
      toast(`已删除好友${friend.name}`);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      onClose();
    },
    onError: () => toast("删除没成功，再试一次"),
  });
  const myMoments = home.moments.filter((m) => m.characterId === friend.id);
  return (
    <div className="page-in">
      <div className="sticky top-0 z-30 -mx-4 px-5 pt-4 pb-2.5 bg-[var(--bg)]/90 backdrop-blur-md flex items-center gap-2">
        <button type="button" aria-label="返回" onClick={onClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center"><ChevronLeft size={20} /></button>
        <h1 className="font-hand text-2xl">{friend.name}的主页</h1>
      </div>

      <section className="paper-card relative mt-5 p-5 pt-7 text-center overflow-hidden">
        <Washi seed={friend.id} className="-top-1 left-10" rotate={-6} />
        <Washi seed={friend.id + 2} className="-top-1 right-10" rotate={5} />
        <div className="relative inline-block">
          {friend.avatarUrl ? (
            <figure className="polaroid -rotate-2 w-[190px]">
              <button type="button" aria-label={`查看${friend.name}的生活照大图`}
                data-lightbox-anchor={`friend-photo-${friend.id}`}
                onClick={() => lightbox.open(
                  [{ id: friend.id, src: friend.avatarUrl!, alt: `${friend.name}的生活照`, caption: `${friend.name} · ${friend.city}`, anchor: `friend-photo-${friend.id}`, saveName: photoSaveBase(friend.name) }], 0)}
                className="relative block w-full cursor-zoom-in">
                <img src={friend.avatarUrl} alt={`${friend.name}的生活照`} className="w-full aspect-[3/4] object-cover rounded-[2px]" />
                <ZoomBadge />
              </button>
              <figcaption className="font-hand text-[#7a6a52] mt-1 h-5">{friend.city} · {friend.name}</figcaption>
            </figure>
          ) : (
            <div className="polaroid -rotate-2 w-[190px]">
              <div className="w-full aspect-[3/4] flex flex-col items-center justify-center gap-2 text-[var(--dim)]"
                style={{ background: `linear-gradient(150deg, ${AVATAR_BG[friend.id % AVATAR_BG.length]}, var(--surface2))` }}>
                <Camera size={32} className="wiggle" /><span className="font-hand text-sm">生活照冲洗中…</span>
              </div>
              <div className="font-hand text-[#7a6a52] mt-1 h-5">{friend.city} · {friend.name}</div>
            </div>
          )}
          <span className="stamp absolute -right-7 bottom-8 text-sm bg-[var(--surface)]/70">{friend.blocked ? "已拉黑" : RELATIONSHIP_LABEL[friend.relationship]}</span>
        </div>
        <h2 className="font-hand text-3xl mt-4">{friend.name}
          <span className="text-base text-[var(--dim)] ml-2 font-sans">{friend.age}岁 · {friend.gender}</span>
        </h2>
        <p className="text-sm text-[var(--dim)] mt-1 inline-flex items-center gap-1 justify-center">
          <MapPin size={13} className="text-[var(--stamp)]" />
          {friend.country === "中国" ? friend.city : `${friend.country} · ${friend.city}`} · {friend.occupation}
        </p>
        <div className="mt-2 flex justify-center"><LanguageSticker language={friend.language} /></div>
        {friend.signature && <p className="font-hand text-lg mt-2 text-[var(--accent-deep)]">「{friend.signature}」</p>}
        <TranslationToggle translation={friend.signatureTranslation} className="max-w-md mx-auto text-left" />
        <p className="text-[15px] leading-relaxed mt-3 max-w-md mx-auto">{friend.intro}</p>
        <TranslationToggle translation={friend.introTranslation} className="max-w-md mx-auto text-left" />
        <div className="flex flex-wrap justify-center gap-1.5 mt-3">
          {friend.tags.map((t, i) => (
            <span key={t} className="sticker text-[#5b4632]"
              style={{ background: AVATAR_BG[(friend.id + i) % AVATAR_BG.length], transform: `rotate(${i % 2 ? 1.5 : -1.5}deg)` }}>#{t}</span>
          ))}
        </div>
        <div className="mt-4 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2">
            <RelationshipSticker friend={friend} className="-rotate-2" />
            <span className="flex gap-0.5" aria-label={`亲近程度 ${friend.affectionBand}/5`}>
              {[0, 1, 2, 3, 4].map((i) => (
                <Heart key={i} size={16}
                  className={i < friend.affectionBand ? "text-[var(--accent)]" : "text-[var(--border)]"}
                  fill={i < friend.affectionBand ? "currentColor" : "none"} />
              ))}
            </span>
          </div>
          <p className="text-sm text-[var(--dim)] font-hand">
            {friend.blocked ? "TA把你拉黑了，朋友圈也看不到了" : RELATIONSHIP_DESC[friend.relationship]}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-3 mt-5">
          <button type="button" onClick={() => onChat(friend.id)}
            className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2.5 inline-flex items-center gap-2">
            <MessageCircle size={18} />发消息
          </button>
          {!confirmDelete ? (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="btn-hand bg-[var(--surface2)] px-4 py-2.5 inline-flex items-center gap-1.5 text-sm">
              <Trash2 size={15} />删除好友
            </button>
          ) : (
            <button type="button" onClick={() => del.mutate()} disabled={del.isPending}
              className="btn-hand bg-[var(--stamp)] text-white px-4 py-2.5 text-sm">
              {del.isPending ? "删除中…" : "确认删除？动态和聊天都会消失"}
            </button>
          )}
          {home.isOwner && home.settings.showArchive && (
            <button type="button" onClick={() => onOpenArchive(friend.id)}
              aria-label={`查看${friend.name}的角色档案`}
              className="btn-hand bg-[var(--mustard)] text-[#4a3808] px-4 py-2.5 inline-flex items-center gap-1.5 text-sm">
              <Archive size={15} />查看档案
            </button>
          )}
        </div>
      </section>
      {home.settings.manualAffection && <AffectionEditor friend={friend} toast={toast} />}
      {friend.blocked && <ReaddForm home={home} friend={friend} toast={toast} />}

      <h2 className="font-hand text-xl mt-7 mb-3 px-1 flex items-center gap-2">
        <NotebookPen size={19} className="text-[var(--matcha)]" />{friend.name}的朋友圈
      </h2>
      {friend.blocked ? (
        <p className="paper-card p-6 text-center text-sm text-[var(--dim)] font-hand">
          对方已开启好友验证，你还不是他（她）的好友，看不到TA的朋友圈
        </p>
      ) : myMoments.length === 0 ? (
        <p className="paper-card p-6 text-center text-sm text-[var(--dim)] font-hand">TA 最近还没发过动态</p>
      ) : (
        <div className="space-y-5">
          {myMoments.map((m) => (
            <MomentCard key={m.id} moment={m} friend={friend} onProfile={() => undefined} nickname={home.settings.nickname} toast={toast}
              gallery={myMoments.filter((x) => x.photoUrl || x.videoUrl).map((x) => ({
                id: x.id, src: (x.videoUrl ?? x.photoUrl)!,
                kind: x.videoUrl ? "video" as const : "image" as const,
                poster: x.videoPosterUrl,
                alt: `${friend.name}分享的${x.videoUrl ? "视频" : "照片"}`,
                caption: `${friend.name} · ${x.location || friend.city}`,
                anchor: `moment-${x.id}`,
                saveName: photoSaveBase(friend.name, x.createdAt),
              }))} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- archive export package （打包导出） ----------------
   The browser packs the zip (only it can read blob bytes), then
   sends it to the server in small chunks; the server stores it in
   the space's own blobs under an export id and writes the real
   .zip file into the owner's Muse workspace. The owner copies a
   prompt carrying that id into the Muse main chat and Muse sends
   the workspace file straight back as an attachment — no base64
   through the chat, no external transfer service, so the app
   stays safe to publish. Media is already compressed
   (webp/mp3/mp4), so a plain STORE zip is the right tool. */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC_TABLE[(crc ^ (bytes[i] as number)) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBlob(entries: Array<{ path: string; data: Uint8Array }>): Blob {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5)
    | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9)
    | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.path);
    const crc = crc32(entry.data);
    const size = entry.data.byteLength;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x800, true); // UTF-8 filenames
    local.setUint16(8, 0, true); // STORE
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.byteLength, true);
    local.setUint16(28, 0, true);
    parts.push(local.buffer, name as BlobPart, entry.data as BlobPart);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, size, true);
    cen.setUint32(24, size, true);
    cen.setUint16(28, name.byteLength, true);
    cen.setUint32(42, offset, true);
    central.push(cen.buffer, name as BlobPart);
    offset += 30 + name.byteLength + size;
  }
  const centralSize = central.reduce(
    (sum, p) => sum + (p instanceof ArrayBuffer ? p.byteLength : (p as Uint8Array).byteLength), 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, offset, true);
  return new Blob([...parts, ...central, eocd.buffer], { type: "application/zip" });
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

type ExportPackageData = ApiResponse<typeof api, "getCharacterExportData">;
type ExportPhase =
  | { kind: "idle" }
  | { kind: "working"; label: string; done: number; total: number }
  | {
    kind: "done"; exportId: string; downloadUrl: string;
    fileName: string; sizeBytes: number;
    expiresAt: string; missing: number;
    /** Zip already landed in the Muse workspace (file body ready
        to send); null when materialization will happen on demand
        when Muse asks for the export id. */
    fileReady: boolean;
  }
  | { kind: "error"; message: string; fileName?: string; hasZip?: boolean };

function ExportPanel({ buttonLabel, promptLabel, load, toast }: {
  buttonLabel: string;
  /** What the copied prompt asks Muse for, e.g. 某位好友的档案. */
  promptLabel: string;
  load: () => Promise<ExportPackageData>;
  toast: (m: string) => void;
}) {
  const [phase, setPhase] = useState<ExportPhase>({ kind: "idle" });
  const cancelledRef = useRef(false);
  const sessionRef = useRef<string | null>(null);
  // The packed zip stays in hand so 「直接下载」 can fire
  // synchronously from the click (user gesture intact).
  const zipRef = useRef<{ blob: Blob; fileName: string } | null>(null);

  const downloadZip = () => {
    const packed = zipRef.current;
    if (!packed) {
      toast("压缩包还没打好，先点打包导出");
      return;
    }
    const { blob, fileName } = packed;
    // Phones (iOS Safari especially) often swallow blob-URL
    // downloads inside an iframe; the system share sheet saving
    // to Files is the reliable path there. Desktop keeps the
    // classic anchor download. Both run synchronously in the
    // click handler so the user gesture is never lost.
    const file = new File([blob], fileName, { type: "application/zip" });
    const nav = navigator as Navigator & {
      canShare?: (data: { files: File[] }) => boolean;
      share?: (data: { files: File[]; title?: string }) => Promise<void>;
    };
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const anchorDownload = () => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    if (coarse && nav.canShare?.({ files: [file] }) && nav.share) {
      nav.share({ files: [file], title: fileName })
        .then(() => toast("在分享面板里选「存储到文件」就能保存啦"))
        .catch((e: unknown) => {
          if (e instanceof Error && e.name === "AbortError") return;
          anchorDownload();
          toast("开始下载了；没反应的话，复制提示词发到 Muse 主对话框获取");
        });
      return;
    }
    anchorDownload();
    toast("开始下载了；浏览器没反应的话，复制提示词发到 Muse 主对话框获取");
  };

  const run = async () => {
    cancelledRef.current = false;
    sessionRef.current = null;
    let blobUrl: string | undefined;
    let fileName: string | undefined;
    let stage = "整理资料";
    try {
      setPhase({ kind: "working", label: "整理资料", done: 0, total: 1 });
      const data = await load();
      fileName = data.fileName;
      const entries: Array<{ path: string; data: Uint8Array }> =
        data.documents.map((d) => ({
          path: d.path, data: new TextEncoder().encode(d.text),
        }));
      let missing = 0;
      let fetched = 0;
      const total = data.files.length;
      stage = "收拾照片语音视频";
      setPhase({ kind: "working", label: "收拾照片语音视频", done: 0, total });
      const queue = [...data.files];
      const workers = Array.from({ length: 4 }, async () => {
        for (;;) {
          if (cancelledRef.current) return;
          const file = queue.shift();
          if (!file) return;
          try {
            const r = await fetch(file.url);
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const buf = new Uint8Array(await r.arrayBuffer());
            entries.push({ path: file.path, data: buf });
          } catch {
            missing++;
          }
          fetched++;
          setPhase({
            kind: "working", label: "收拾照片语音视频", done: fetched, total,
          });
        }
      });
      await Promise.all(workers);
      if (cancelledRef.current) { setPhase({ kind: "idle" }); return; }
      stage = "打包压缩";
      setPhase({ kind: "working", label: "打包压缩", done: 0, total: 1 });
      // Stable order: documents first, then media by path.
      const docPaths = new Set(data.documents.map((d) => d.path));
      entries.sort((a, b) => {
        const da = docPaths.has(a.path) ? 0 : 1;
        const db = docPaths.has(b.path) ? 0 : 1;
        return da - db || a.path.localeCompare(b.path);
      });
      const zip = buildZipBlob(entries);
      zipRef.current = { blob: zip, fileName: data.fileName };
      blobUrl = "packed";
      const bytes = new Uint8Array(await zip.arrayBuffer());
      if (bytes.byteLength > 190_000_000) {
        throw new Error(
          `压缩包有 ${formatBytes(bytes.byteLength)}，太大了存不进空间，先用下面的「直接下载 zip」保存到本机`);
      }
      // Small chunks: a 3MB chunk is ~4MB of base64 JSON, which the
      // action gateway rejects/times out on without confirming —
      // that was the real-world export failure. 512KB raw (~683KB
      // base64) per request, a few in parallel, each retried (the
      // server replaces a re-sent chunk, so retries are safe).
      const CHUNK = 512 * 1024;
      const chunkCount = Math.max(1, Math.ceil(bytes.byteLength / CHUNK));
      stage = "保存打包文件";
      const { sessionId } = await api.startExportUpload({
        fileName: data.fileName, totalBytes: bytes.byteLength, chunkCount,
      });
      sessionRef.current = sessionId;
      let uploadedChunks = 0;
      const chunkQueue = Array.from({ length: chunkCount }, (_, i) => i);
      const chunkWorkers = Array.from({ length: 3 }, async () => {
        for (;;) {
          if (cancelledRef.current) return;
          const i = chunkQueue.shift();
          if (i === undefined) return;
          const dataBase64 = bytesToBase64(
            bytes.subarray(i * CHUNK, (i + 1) * CHUNK));
          let lastError: unknown = null;
          for (let attempt = 0; attempt < 4; attempt++) {
            try {
              await api.uploadExportChunk({ sessionId, index: i, dataBase64 });
              lastError = null;
              break;
            } catch (e) {
              lastError = e;
              await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            }
          }
          if (lastError) throw lastError;
          uploadedChunks++;
          setPhase({
            kind: "working", label: "保存打包文件",
            done: uploadedChunks, total: chunkCount,
          });
        }
      });
      await Promise.all(chunkWorkers);
      if (cancelledRef.current) {
        await api.abortExportUpload({ sessionId }).catch(() => undefined);
        sessionRef.current = null;
        setPhase({ kind: "idle" });
        return;
      }
      stage = "生成导出ID";
      setPhase({
        kind: "working", label: "生成导出ID", done: chunkCount, total: chunkCount,
      });
      // Finish is idempotent server-side: if a call times out
      // without confirming, asking again returns the same link
      // (or picks the upload back up) instead of failing.
      let done: ApiResponse<typeof api, "finishExportUpload"> | null = null;
      let finishError: unknown = null;
      for (let attempt = 0; attempt < 10 && !done; attempt++) {
        try {
          done = await api.finishExportUpload({ sessionId });
        } catch (e) {
          finishError = e;
          const msg = e instanceof Error ? e.message : "";
          // Definite server answers won't change by asking again.
          if (/分片还没传完|大小不对|会话不存在/.test(msg)) break;
          await new Promise((r) => setTimeout(r, 2500 + attempt * 1500));
        }
      }
      if (!done) throw finishError ?? new Error("生成导出ID没成功");
      sessionRef.current = null;
      setPhase({
        kind: "done", exportId: done.exportId,
        downloadUrl: done.downloadUrl, fileName: done.fileName,
        sizeBytes: done.sizeBytes, expiresAt: done.expiresAt,
        missing, fileReady: !!done.filePath,
      });
      playSound("exportDone");
      toast("打包好了，复制提示词发到 Muse 主对话框就能拿到文件");
    } catch (e) {
      if (sessionRef.current) {
        await api.abortExportUpload({ sessionId: sessionRef.current })
          .catch(() => undefined);
        sessionRef.current = null;
      }
      // Chinese hand-journal wording only: the server's own Chinese
      // message passes through, anything else (gateway timeouts,
      // unconfirmed results) is described by the stage it died in.
      const raw = e instanceof Error ? e.message : "";
      const message = /[\u4e00-\u9fff]/.test(raw)
        ? raw
        : `${stage}时连接中断、没能确认结果，检查一下网络再试一次${blobUrl ? "；压缩包已经打好了，也可以直接下载 zip 保存到本机" : ""}`;
      setPhase({ kind: "error", message, fileName, hasZip: !!blobUrl });
      toast("导出没完成，看看下面的说明");
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast("提示词已复制，去 Muse 主对话框粘贴发送吧");
    } catch {
      toast("复制没成功，长按提示词手动复制");
    }
  };

  return (
    <div>
      {phase.kind === "idle" && (
        <button type="button" onClick={() => void run()}
          className="btn-hand bg-[var(--sky)] text-white px-4 py-2 inline-flex items-center gap-1.5 text-sm">
          <Package size={15} />{buttonLabel}
        </button>
      )}
      {phase.kind === "working" && (
        <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Package size={16} className="text-[var(--accent)] wiggle shrink-0" />
            <p className="font-hand flex-1 min-w-0">
              {phase.label}…{phase.total > 1 ? ` ${phase.done}/${phase.total}` : ""}
            </p>
            <button type="button" aria-label="取消导出"
              onClick={() => { cancelledRef.current = true; }}
              className="btn-hand bg-[var(--surface2)] px-3 py-1 text-sm shrink-0">
              取消
            </button>
          </div>
          <div className="mt-2.5 h-2.5 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface2)]"
            role="progressbar" aria-label={phase.label}
            aria-valuenow={phase.done} aria-valuemax={phase.total}>
            <div className="h-full rounded-full bg-[var(--sky)] transition-all"
              style={{ width: `${phase.total ? Math.round((phase.done / phase.total) * 100) : 0}%` }} />
          </div>
        </div>
      )}
      {phase.kind === "done" && (
        <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3">
          <p className="font-hand text-lg flex items-center gap-1.5">
            <Check size={17} className="text-[var(--matcha)]" />
            打包好了 · {phase.fileName}（{formatBytes(phase.sizeBytes)}）
          </p>
          {phase.missing > 0 && (
            <p className="mt-1 text-sm text-[var(--stamp)]">
              有 {phase.missing} 个文件没收进来（可能已损坏），其余都在包里。
            </p>
          )}
          <p className="mt-2 text-sm leading-relaxed">
            复制下面这条提示词，发送到 Muse 主对话框，Muse 就会把打包文件发给你：
          </p>
          <div className="mt-2 flex gap-2">
            <input readOnly aria-label="导出提示词"
              value={`请把「慢慢来」里${promptLabel}的打包文件发给我，导出ID：${phase.exportId}`}
              onFocus={(e) => e.target.select()}
              className="flex-1 min-w-0 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm outline-none" />
            <button type="button"
              onClick={() => void copyLink(
                `请把「慢慢来」里${promptLabel}的打包文件发给我，导出ID：${phase.exportId}`)}
              aria-label="复制导出提示词"
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-3.5 py-2 inline-flex items-center gap-1 text-sm shrink-0">
              <Copy size={14} />复制提示词
            </button>
          </div>
          <p className="mt-2 text-sm text-[var(--dim)] leading-relaxed">
            {phase.fileReady
              ? "打包文件已经直接存进 Muse 的工作区了，Muse 收到提示词就能把文件本体发给你。"
              : "打包文件存在空间里，Muse 收到提示词后会把文件本体取出来发给你。"}
            {fullDate(phase.expiresAt)} 前都能取，过期会自动清理。
          </p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button type="button" onClick={downloadZip}
              className="btn-hand bg-[var(--sky)] text-white px-4 py-2 inline-flex items-center gap-1.5 text-sm">
              <Download size={15} />直接下载 zip
            </button>
            <a href={phase.downloadUrl} target="_blank" rel="noreferrer"
              download={phase.fileName}
              className="btn-hand bg-[var(--surface2)] px-4 py-2 inline-flex items-center gap-1.5 text-sm">
              <ExternalLink size={15} />在新窗口打开文件
            </a>
            <button type="button" onClick={() => setPhase({ kind: "idle" })}
              className="btn-hand bg-[var(--surface2)] px-4 py-2 text-sm">
              重新打包
            </button>
          </div>
        </div>
      )}
      {phase.kind === "error" && (
        <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3">
          <p className="font-hand text-lg">导出没完成</p>
          <p className="mt-1 text-sm text-[var(--dim)] leading-relaxed">{phase.message}</p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            {phase.hasZip && phase.fileName && (
              <button type="button" onClick={downloadZip}
                className="btn-hand bg-[var(--sky)] text-white px-4 py-2 inline-flex items-center gap-1.5 text-sm">
                <Download size={15} />直接下载 zip
              </button>
            )}
            <button type="button" onClick={() => void run()}
              className="btn-hand bg-[var(--surface2)] px-4 py-2 text-sm">
              再试一次
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- character archive （角色档案） ----------------
   Owner-only backstage dossier, reached from the profile page when
   the 展示角色档案 setting is on. Everything about one friend in
   one place: basic info, appearance anchor, four-panel sheet, all
   photos, the full settings document, affection + history, voice,
   memory, all moments and the complete chat log. */

type ArchiveData = ApiResponse<typeof api, "getCharacterArchive">;

/** Prefill the 修改档案 editor with everything the dossier shows. */
function editInitialFromArchive(data: ArchiveData): CharacterEditInitial {
  const b = data.basic;
  return {
    characterId: b.id,
    draft: {
      name: b.name, age: String(b.age),
      gender: b.gender === "男" ? "男" : "女",
      city: b.city, country: b.country, occupation: b.occupation,
      signature: b.signature, intro: b.intro,
      tagsText: b.tags.join("、"),
      appearance: data.appearance,
      personalitySeed: data.doc.seed?.personality ?? "",
      background: data.doc.background,
      personalityDetail: data.doc.personalityDetail,
      habits: data.doc.habits, likes: data.doc.likes,
      dislikes: data.doc.dislikes,
      speakingStyle: data.doc.speakingStyle,
      chatStyleMode: data.doc.chatStyle?.mode ?? "",
      chatStyleDescription: data.doc.chatStyle?.description ?? "",
      catchphrase: data.doc.catchphrase,
      voiceDescription: data.voice?.voiceDescription ?? "",
      currentState: data.doc.currentState,
      recentPlan: data.doc.recentPlan,
      rhythm: data.doc.seed?.rhythm ?? "",
      postStyle: data.doc.seed?.postStyle ?? "",
      worry: data.doc.seed?.worry ?? "",
      nativeLanguage: data.language.nativeLanguage,
      chineseLevel: data.language.chineseLevel,
      languageBackground: data.language.background,
      introTranslationZh: b.introTranslation ?? "",
      signatureTranslationZh: b.signatureTranslation ?? "",
      relationshipToUser: data.doc.relationshipToUser,
    },
    affection: b.affection ?? 5,
    relationship: b.relationship,
    voiceId: data.voice?.voiceId ?? "",
    voiceSpeed: data.voice?.speed ?? 100,
    avatar: b.avatarUrl ? {
      url: b.avatarUrl, blobKey: b.avatarBlobKey ?? "", source: "existing",
    } : null,
    sheet: data.sheetUrl ? {
      url: data.sheetUrl, blobKey: data.sheetBlobKey ?? "", source: "existing",
    } : null,
    memorySummary: data.memorySummary,
    importantMemories: data.importantMemories,
  };
}
const PHOTO_KIND_LABEL: Record<ArchiveData["photos"][number]["kind"], string> = {
  avatar: "生活照", moment: "朋友圈", "chat-character": "TA发的", "chat-user": "我发的",
};

function fullDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${clock(iso)}`;
}

/** Long dossier text stays folded to a few lines until expanded. */
function ExpandableText({ text, limit = 200, className = "" }: {
  text: string; limit?: number; className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > limit;
  return (
    <div>
      <p className={`whitespace-pre-wrap break-words leading-relaxed ${className} ${long && !expanded ? "line-clamp-4" : ""}`}>
        {text}
      </p>
      {long && (
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}
          className="mt-1.5 inline-flex items-center gap-0.5 text-sm font-hand text-[var(--accent-deep)]">
          {expanded ? "收起" : "展开全文"}
          <ChevronDown size={14} className={expanded ? "rotate-180 transition-transform" : "transition-transform"} />
        </button>
      )}
    </div>
  );
}

function ArchiveSection({ id, title, icon, seed, badge, collapsible = false, defaultOpen = true, children }: {
  id: string; title: string; icon: ReactNode; seed: number; badge?: ReactNode;
  collapsible?: boolean; defaultOpen?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const header = (
    <>
      <span className="text-[var(--accent)] shrink-0">{icon}</span>
      <h2 className="font-hand text-xl flex-1 text-left">{title}</h2>
      {badge}
      {collapsible && (
        <span className="btn-hand bg-[var(--surface2)] w-9 h-9 flex items-center justify-center shrink-0" aria-hidden>
          <ChevronDown size={18} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
        </span>
      )}
    </>
  );
  return (
    <section id={id} aria-label={title} className="paper-card relative mt-6 scroll-mt-[7.5rem] p-5 pt-6">
      <Washi seed={seed} className="-top-2.5 left-10" rotate={-4} />
      {collapsible ? (
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
          aria-label={`${open ? "收起" : "展开"}${title}`}
          className="flex w-full items-center gap-2">
          {header}
        </button>
      ) : (
        <div className="flex items-center gap-2">{header}</div>
      )}
      {open && <div className="mt-3">{children}</div>}
    </section>
  );
}

function DocField({ label, text, limit = 200 }: { label: string; text: string; limit?: number }) {
  if (!text.trim()) return null;
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <h3 className="font-hand text-base text-[var(--accent-deep)]">{label}</h3>
      <ExpandableText text={text} limit={limit} className="mt-1 text-[15px]" />
    </div>
  );
}

const MEMORY_CATEGORY_BG: Record<string, string> = {
  "用户信息": "#a9cbdd", "约定承诺": "#f2d98c", "重要事件": "#f4b8c8",
  "情绪节点": "#e5c6e8", "照片视频": "#b7d8b0", "其他": "#e8ddc4",
};

/** 重要记忆： dated facts the character keeps forever, searchable
    and filterable by category. Newest first. */
function ImportantMemoriesBody({ memories }: {
  memories: ArchiveData["importantMemories"];
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("全部");
  const categories = ["全部", ...Object.keys(MEMORY_CATEGORY_BG)
    .filter((c) => memories.some((m) => m.category === c))];
  const q = query.trim().toLowerCase();
  const filtered = [...memories].reverse().filter((m) =>
    (category === "全部" || m.category === category)
    && (!q || m.text.toLowerCase().includes(q)));
  if (memories.length === 0) {
    return (
      <div>
        <p className="text-sm text-[var(--dim)] font-hand">已储存 0 / 100 条</p>
        <p className="mt-1.5 text-sm text-[var(--dim)] font-hand leading-relaxed">
          还没有重要记忆。聊到值得记一辈子的事——你的信息、约定、重要时刻——TA会逐条记在这里。
        </p>
      </div>
    );
  }
  return (
    <div>
      <p className="mb-2.5 text-sm text-[var(--dim)] font-hand">
        已储存 {memories.length} / 100 条
        {memories.length >= 100
          ? " · 已满，TA记新的重要记忆时会先删一条旧的"
          : ""}
      </p>
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
        <input type="search" aria-label="搜索重要记忆"
          value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索重要记忆…"
          className="w-full rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] py-2 pl-10 pr-4 outline-none focus:border-[var(--accent)]" />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="按分类筛选重要记忆">
        {categories.map((c) => (
          <button key={c} type="button" onClick={() => setCategory(c)}
            aria-pressed={category === c}
            className={`btn-hand px-3 py-0.5 text-sm ${
              category === c
                ? "bg-[var(--accent)] text-[var(--on-accent)]"
                : "bg-[var(--surface)]"}`}>
            {c}
          </button>
        ))}
      </div>
      {filtered.length === 0 ? (
        <p className="mt-4 text-center text-sm text-[var(--dim)] font-hand">
          没有找到这样的记忆，换个词试试。
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-dashed divide-[var(--border)]">
          {filtered.map((m) => (
            <li key={m.id} className="flex gap-2.5 py-3 first:pt-1 last:pb-0">
              <span className="sticker h-fit shrink-0 font-hand text-[#5b4632]"
                style={{ background: MEMORY_CATEGORY_BG[m.category] ?? "#e8ddc4" }}>
                <Bookmark size={11} />{m.category}
              </span>
              <div className="min-w-0 flex-1">
                <p className="break-words text-[15px] leading-relaxed">{m.text}</p>
                <p className="mt-0.5 text-xs text-[var(--dim)]">{fullDate(m.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const SHARED_MEMORY_SOURCES = ["手动", "Muse对话", "X", "小红书", "抖音", "其他"];
const SHARED_SOURCE_BG: Record<string, string> = {
  "手动": "#e8ddc4", "Muse对话": "#e5c6e8", "X": "#d7dee6",
  "小红书": "#f4b8c8", "抖音": "#b7d8b0", "其他": "#f2d98c",
};

/** 共享记忆： experiences the character really had outside the app
    (real-platform posts/browsing, conversations with the owner
    through Muse), synced in by the owner or the owner's Muse.
    Its own section, apart from 重要记忆； newest first, owner can
    add and delete entries by hand. Whatever is written here, the
    character remembers in chat. */
function SharedMemoriesBody({ friend, memories, toast }: {
  friend: Friend; memories: ArchiveData["sharedMemories"];
  toast: (m: string) => void;
}) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [source, setSource] = useState("手动");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [draftError, setDraftError] = useState("");
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["archive", friend.id] });
  const add = useMutation({
    mutationFn: () => api.addSharedMemory({
      characterId: friend.id, content: draft.trim(), source,
    }),
    onSuccess: () => {
      setDraft("");
      setDraftError("");
      invalidate();
      toast(`记下了，${friend.name}聊天时会记得这段经历`);
    },
    onError: (e) => toast(e instanceof Error ? e.message : "没能记下，再试一次"),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteSharedMemory({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      invalidate();
      toast("这条共享记忆已经删掉");
    },
    onError: (e) => toast(e instanceof Error ? e.message : "没能删掉，再试一次"),
  });
  const submit = () => {
    if (!draft.trim()) {
      setDraftError("先写下这段经历，再记下来");
      return;
    }
    add.mutate();
  };
  return (
    <div>
      <p className="text-sm text-[var(--dim)] font-hand leading-relaxed">
        这里记{friend.name}在应用外真实经历过的事——在现实平台发过的帖、刷到过的内容、和你在 Muse 里聊过的事。
        写进来以后，TA在应用里聊天时就会记得，能自然提起；和上面「重要记忆」（TA从应用内聊天里自己记下的）是分开的两本账。
      </p>

      <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] p-3.5">
        <label htmlFor={`shared-memory-draft-${friend.id}`}
          className="font-hand text-base text-[var(--accent-deep)]">
          记一段新经历
        </label>
        <textarea {...FIELDS.addSharedMemory.content}
          id={`shared-memory-draft-${friend.id}`}
          aria-label="共享记忆内容"
          value={draft} rows={3}
          onChange={(e) => { setDraft(e.target.value); setDraftError(""); }}
          placeholder="比如：今晚发了一条帖子，很多人留言，聊得很开心。"
          className="mt-2 w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[15px] leading-relaxed outline-none focus:border-[var(--accent)]" />
        {draftError && (
          <p className="mt-1.5 text-sm text-[var(--stamp)] font-hand">{draftError}</p>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <label className="text-sm font-hand text-[var(--dim)]"
            htmlFor={`shared-memory-source-${friend.id}`}>来源</label>
          <select id={`shared-memory-source-${friend.id}`}
            aria-label="共享记忆来源"
            value={source} onChange={(e) => setSource(e.target.value)}
            className="btn-hand bg-[var(--surface)] px-3 py-1 text-sm outline-none">
            {SHARED_MEMORY_SOURCES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <span className="flex-1" />
          <button type="button" onClick={submit} disabled={add.isPending}
            className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-5 py-1.5 inline-flex items-center gap-1.5">
            <Plus size={15} />{add.isPending ? "正在记下…" : "记下来"}
          </button>
        </div>
      </div>

      {memories.length === 0 ? (
        <p className="mt-4 text-center text-sm text-[var(--dim)] font-hand leading-relaxed">
          还没有共享记忆。TA在现实平台的经历、和你在 Muse 里的对话，
          同步进来以后会出现在这里。
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-dashed divide-[var(--border)]">
          {memories.map((m) => (
            <li key={m.id} className="flex gap-2.5 py-3 last:pb-0">
              <span className="sticker h-fit shrink-0 font-hand text-[#5b4632]"
                style={{ background: SHARED_SOURCE_BG[m.source] ?? "#e8ddc4" }}>
                {m.source}
              </span>
              <div className="min-w-0 flex-1">
                <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                  {m.content}
                </p>
                <p className="mt-0.5 text-xs text-[var(--dim)]">{fullDate(m.createdAt)}</p>
              </div>
              {confirmDeleteId === m.id ? (
                <span className="flex shrink-0 flex-col gap-1.5">
                  <button type="button" disabled={remove.isPending}
                    aria-label="确认删除这条共享记忆"
                    onClick={() => remove.mutate(m.id)}
                    className="btn-hand bg-[var(--stamp)] px-3 py-0.5 text-sm text-white">
                    {remove.isPending ? "删除中…" : "确认删除"}
                  </button>
                  <button type="button"
                    aria-label="取消删除这条共享记忆"
                    onClick={() => setConfirmDeleteId(null)}
                    className="btn-hand bg-[var(--surface2)] px-3 py-0.5 text-sm">
                    取消
                  </button>
                </span>
              ) : (
                <button type="button"
                  aria-label={`删除这条共享记忆：${m.content.slice(0, 20)}`}
                  onClick={() => setConfirmDeleteId(m.id)}
                  className="btn-hand bg-[var(--surface)] w-9 h-9 flex shrink-0 items-center justify-center text-[var(--dim)]">
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 音色档案： current fixed voice, plus owner hand-picking from the
    catalog (Mellow Saxophone included) with synthesized previews. */
function VoiceArchiveBody({ friend, data, toast }: {
  friend: Friend; data: ArchiveData; toast: (m: string) => void;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(data.voice?.voiceId ?? "");
  const [speed, setSpeed] = useState(data.voice?.speed ?? 100);
  const [previews, setPreviews] = useState<Record<string, {
    status: "pending" | "ready" | "failed"; url: string | null;
  }>>({});
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pollRef = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    window.clearInterval(pollRef.current);
    audioRef.current?.pause();
  }, []);

  const save = useMutation({
    mutationFn: () => api.setCharacterVoice({
      characterId: friend.id, voiceId: selected, speed,
    }),
    onSuccess: (r) => {
      playSound("success");
      toast(`已换成「${r.voiceName}」，之后${friend.name}的语音都用这个声音`);
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: ["archive", friend.id] });
    },
    onError: (e) => toast(e instanceof Error ? e.message : "换音色没成功，再试一次"),
  });

  const playPreview = (key: string, url: string) => {
    if (playingKey === key) {
      audioRef.current?.pause();
      setPlayingKey(null);
      return;
    }
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    audio.src = url;
    audio.onended = () => setPlayingKey(null);
    void audio.play().then(() => setPlayingKey(key)).catch(() => {
      toast("试听播放没成功，再点一次");
    });
  };

  const preview = async (voiceId: string) => {
    const key = `${voiceId}|${speed}`;
    const cached = previews[key];
    if (cached?.status === "ready" && cached.url) {
      playPreview(key, cached.url);
      return;
    }
    if (cached?.status === "pending") return;
    setPreviews((p) => ({ ...p, [key]: { status: "pending", url: null } }));
    try {
      let r = await api.previewCharacterVoice({
        characterId: friend.id, voiceId, speed,
      });
      let tries = 0;
      while (r.status === "pending" && tries < 45) {
        await new Promise((resolve) => { window.setTimeout(resolve, 2500); });
        tries++;
        r = await api.previewCharacterVoice({
          characterId: friend.id, voiceId, speed,
        });
      }
      setPreviews((p) => ({ ...p, [key]: { status: r.status, url: r.url } }));
      if (r.status === "ready" && r.url) playPreview(key, r.url);
      else if (r.status === "failed") toast("试听合成没成功，再试一次");
      else toast("试听还在合成，稍等再点");
    } catch (e) {
      setPreviews((p) => ({ ...p, [key]: { status: "failed", url: null } }));
      toast(e instanceof Error ? e.message : "试听没成功，再试一次");
    }
  };

  if (!data.voice) {
    return <p className="text-sm text-[var(--dim)] font-hand">音色还在分配中，稍后再来看看。</p>;
  }
  const voice = data.voice;
  return (
    <div>
      <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs text-[var(--dim)]">固定音色{voice.manual ? "（手动选定）" : ""}</dt>
          <dd className="mt-0.5 break-words font-hand text-lg">
            {voice.voiceName || "待分配"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-[var(--dim)]">语速</dt>
          <dd className="mt-0.5 font-medium">{voice.speed}（100 为正常语速）</dd>
        </div>
        {voice.description && (
          <div className="min-w-0">
            <dt className="text-xs text-[var(--dim)]">音色描述</dt>
            <dd className="mt-0.5 break-words text-[15px]">{voice.description}</dd>
          </div>
        )}
        {voice.voiceDescription && (
          <div className="min-w-0">
            <dt className="text-xs text-[var(--dim)]">设定里的声音</dt>
            <dd className="mt-0.5 break-words text-[15px]">{voice.voiceDescription}</dd>
          </div>
        )}
        {voice.sharedNote && (
          <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3 sm:col-span-2">
            <dt className="text-xs text-[var(--dim)]">音色复用说明</dt>
            <dd className="mt-1 break-words text-[15px] leading-relaxed">{voice.sharedNote}</dd>
          </div>
        )}
      </dl>

      {!editing ? (
        <button type="button"
          onClick={() => {
            setSelected(voice.voiceId);
            setSpeed(voice.speed);
            setEditing(true);
          }}
          className="btn-hand mt-4 bg-[var(--surface2)] px-4 py-2 inline-flex items-center gap-1.5 text-sm">
          <Volume2 size={15} />更换音色
        </button>
      ) : (
        <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3">
          <p className="font-hand text-base">给{friend.name}选个声音</p>
          <ul className="mt-2.5 space-y-2">
            {data.voiceOptions.map((opt) => {
              const key = `${opt.voiceId}|${speed}`;
              const pv = previews[key];
              const isCurrent = opt.voiceId === voice.voiceId;
              const isSelected = opt.voiceId === selected;
              return (
                <li key={opt.voiceId}
                  className={`flex items-center gap-2.5 rounded-2xl border-2 px-3 py-2.5 ${
                    isSelected
                      ? "border-[var(--accent)] bg-[var(--surface)]"
                      : "border-[var(--border)] bg-[var(--surface)]/60"}`}>
                  <button type="button" role="radio" aria-checked={isSelected}
                    aria-label={`选择音色 ${opt.voiceName}`}
                    onClick={() => setSelected(opt.voiceId)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
                    <span aria-hidden
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                        isSelected ? "border-[var(--accent)]" : "border-[var(--border)]"}`}>
                      {isSelected && <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />}
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-hand text-base">{opt.voiceName}</span>
                        {isCurrent && (
                          <span className="sticker bg-[var(--surface2)] font-hand">当前</span>
                        )}
                        {opt.holders.length > 0 && (
                          <span className="sticker bg-[#f2d98c] font-hand text-[#5b4632]">
                            {opt.holders.join("、")}也在用
                          </span>
                        )}
                      </span>
                      <span className="block break-words text-sm text-[var(--dim)]">
                        {opt.description}
                      </span>
                    </span>
                  </button>
                  <button type="button"
                    aria-label={`试听 ${opt.voiceName}`}
                    disabled={pv?.status === "pending"}
                    onClick={() => void preview(opt.voiceId)}
                    className="btn-hand bg-[var(--surface2)] px-3 py-1.5 inline-flex shrink-0 items-center gap-1 text-sm">
                    {playingKey === key
                      ? <><Pause size={14} />暂停</>
                      : pv?.status === "pending"
                        ? <><Volume2 size={14} className="wiggle" />合成中</>
                        : <><Play size={14} />试听</>}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-3.5 flex items-center gap-3">
            <label htmlFor="voice-speed" className="font-hand shrink-0">语速 {speed}</label>
            <input id="voice-speed" type="range" min={80} max={120} step={1}
              aria-label="语速"
              value={speed} onChange={(e) => setSpeed(Number(e.target.value))}
              className="flex-1 accent-[var(--accent)]" />
            <span className="text-xs text-[var(--dim)] shrink-0">80 慢 · 120 快</span>
          </div>
          <div className="mt-3.5 flex flex-wrap gap-2.5">
            <button type="button" disabled={!selected || save.isPending}
              onClick={() => save.mutate()}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-5 py-2 text-sm">
              {save.isPending ? "保存中…" : "就用这个声音"}
            </button>
            <button type="button" onClick={() => setEditing(false)}
              className="btn-hand bg-[var(--surface2)] px-4 py-2 text-sm">
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ArchivePage({ friend, onClose, toast }: {
  friend: Friend; onClose: () => void; toast: (m: string) => void;
}) {
  const lightbox = useLightbox();
  const archive = useQuery({
    queryKey: ["archive", friend.id],
    queryFn: () => api.getCharacterArchive({ characterId: friend.id }),
  });
  const data = archive.data;
  const [activeSection, setActiveSection] = useState("archive-basic");
  const [chatQuery, setChatQuery] = useState("");
  const [chatVisible, setChatVisible] = useState(120);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const tabRailRef = useRef<HTMLDivElement | null>(null);

  const sections = [
    { id: "archive-basic", label: "基本信息" },
    { id: "archive-appearance", label: "形象基准" },
    { id: "archive-sheet", label: "设定图" },
    { id: "archive-photos", label: "全部照片" },
    { id: "archive-doc", label: "设定文档" },
    { id: "archive-language", label: "语言" },
    { id: "archive-affection", label: "好感度" },
    { id: "archive-voice", label: "音色" },
    { id: "archive-important", label: "重要记忆" },
    { id: "archive-shared", label: "共享记忆" },
    { id: "archive-memory", label: "记忆摘要" },
    { id: "archive-moments", label: "朋友圈" },
    { id: "archive-chat", label: "聊天记录" },
  ];
  // Keep the active tab visible in the rail as the page scrolls
  // (desktop drag/wheel and touch swipe come from ScrollFade).
  useEffect(() => {
    const rail = tabRailRef.current;
    if (!rail) return;
    const btn = rail.querySelector<HTMLButtonElement>(
      `[data-archive-tab="${activeSection}"]`);
    if (!btn) return;
    const railRect = rail.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const delta = btnRect.left - railRect.left
      - (rail.clientWidth - btn.clientWidth) / 2;
    if (Math.abs(delta) > 4) {
      rail.scrollTo({ left: rail.scrollLeft + delta, behavior: "smooth" });
    }
  }, [activeSection]);
  // Scroll-spy: highlight the section currently being read.
  useEffect(() => {
    if (!data) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveSection(entry.target.id);
        }
      },
      { rootMargin: "-25% 0px -65% 0px" },
    );
    for (const s of sections) {
      const el = document.getElementById(s.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const jumpTo = (id: string) => {
    setActiveSection(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const photoGallery: LightboxItem[] = (data?.photos ?? []).map((p) => ({
    src: p.url, alt: p.caption,
    caption: `${friend.name} · ${PHOTO_KIND_LABEL[p.kind]}${p.createdAt ? ` · ${fullDate(p.createdAt)}` : ""}`,
    anchor: `archive-photo-${p.id}`,
    saveName: photoSaveBase(friend.name, p.createdAt ?? undefined),
  }));
  const chatMedia = (data?.messages ?? []).filter(
    (m) => (m.mediaType === "image" || m.mediaType === "video")
      && m.mediaStatus === "ready" && m.mediaUrl);
  const chatGallery: LightboxItem[] = chatMedia.map((m) => ({
    src: m.mediaUrl!,
    kind: m.mediaType === "video" ? "video" as const : "image" as const,
    poster: m.mediaPosterUrl,
    alt: m.mediaDesc || (m.role === "user"
      ? `我发的${m.mediaType === "video" ? "视频" : "照片"}`
      : `${friend.name}发的${m.mediaType === "video" ? "视频" : "照片"}`),
    caption: `${m.role === "user" ? "我" : friend.name} · ${fullDate(m.createdAt)}`,
    anchor: `archive-message-${m.id}`,
    saveName: photoSaveBase(m.role === "user" ? "我" : friend.name, m.createdAt),
  }));
  const momentGallery: LightboxItem[] = (data?.moments ?? [])
    .filter((m) => m.photoUrl || m.videoUrl)
    .map((m) => ({
      src: (m.videoUrl ?? m.photoUrl)!,
      kind: m.videoUrl ? "video" as const : "image" as const,
      poster: m.videoPosterUrl,
      alt: `${friend.name}分享的${m.videoUrl ? "视频" : "照片"}`,
      caption: `${friend.name} · ${m.location || friend.city} · ${fullDate(m.createdAt)}`,
      anchor: `archive-moment-${m.id}`,
      saveName: photoSaveBase(friend.name, m.createdAt),
    }));

  const allMessages = data?.messages ?? [];
  const query = chatQuery.trim().toLowerCase();
  const filteredMessages = query
    ? allMessages.filter((m) =>
      m.text.toLowerCase().includes(query) || m.mediaDesc.toLowerCase().includes(query)
      || (m.translationZh ?? "").toLowerCase().includes(query))
    : allMessages;
  const visibleMessages = filteredMessages.slice(-chatVisible);
  const hiddenEarlier = filteredMessages.length - visibleMessages.length;
  const history = [...(data?.affectionHistory ?? [])].reverse();
  const visibleHistory = historyExpanded ? history : history.slice(0, 12);
  const affection = data?.basic.affection ?? null;

  if (editing && data) {
    return (
      <CreateFriendPage
        key={`edit-${friend.id}`}
        existing={editInitialFromArchive(data)}
        onClose={() => setEditing(false)}
        toast={toast}
        onCreated={() => setEditing(false)} />
    );
  }

  return (
    <div className="page-in">
      <div className="sticky top-0 z-30 -mx-4 px-5 pt-4 pb-2.5 bg-[var(--bg)]/90 backdrop-blur-md flex items-center gap-2">
        <button type="button" aria-label="返回主页" onClick={onClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center shrink-0">
          <ChevronLeft size={20} />
        </button>
        <h1 className="font-hand text-2xl flex-1 min-w-0 truncate">{friend.name}的档案</h1>
        <button type="button" disabled={!data}
          aria-label={`修改${friend.name}的档案`}
          onClick={() => { setEditing(true); scrollAppToTop(); }}
          className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-3 py-1.5 inline-flex items-center gap-1.5 text-sm shrink-0">
          <NotebookPen size={15} />修改档案
        </button>
        <button type="button" aria-expanded={exportOpen}
          aria-label={`打包导出${friend.name}的全部档案`}
          onClick={() => setExportOpen((v) => !v)}
          className="btn-hand bg-[var(--sky)] text-white px-3.5 py-1.5 inline-flex items-center gap-1.5 text-sm shrink-0">
          <Package size={15} />打包导出
        </button>
        <span className="stamp text-sm bg-[var(--surface)]/70 shrink-0 hidden sm:inline-block">角色档案</span>
      </div>
      {exportOpen && (
        <div className="mt-4">
          <ExportPanel
            buttonLabel={`打包${friend.name}的全部档案`}
            promptLabel={`${friend.name}的档案`}
            load={() => api.getCharacterExportData({ characterId: friend.id })}
            toast={toast} />
          <p className="mt-2 text-sm text-[var(--dim)] leading-relaxed">
            AI 友好压缩包：character.json（设定、重要记忆、共享记忆、聊天记录，媒体以相对路径引用）
            + 设定图/头像/全部照片 + 语音 + 视频。打包后复制提示词发到 Muse 主对话框获取文件，也可以直接下载 zip。
          </p>
        </div>
      )}

      {archive.isPending && (
        <div className="pt-20 text-center">
          <Archive size={48} className="mx-auto text-[var(--accent)] floaty" />
          <p className="font-hand text-xl mt-4">正在翻开{friend.name}的档案…</p>
        </div>
      )}
      {archive.error && (
        <div className="paper-card relative mt-10 p-8 text-center">
          <Washi seed={friend.id} className="-top-2.5 left-1/2 -translate-x-1/2" rotate={-2} />
          <p className="font-hand text-xl">档案没打开</p>
          <p className="text-sm text-[var(--dim)] mt-2">
            {archive.error instanceof Error ? archive.error.message : "可能是网络小状况，再试一次。"}
          </p>
          <div className="mt-5 flex justify-center gap-3">
            <button type="button" onClick={() => archive.refetch()}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2">再试一次</button>
            <button type="button" onClick={onClose}
              className="btn-hand bg-[var(--surface2)] px-6 py-2">返回主页</button>
          </div>
        </div>
      )}

      {data && (
        <>
          <nav aria-label="档案分区" className="sticky top-16 z-20 -mx-4 mt-3 bg-[var(--bg)]/85 px-4 py-2 backdrop-blur-md">
            <ScrollFade axis="x" dragScroll ref={tabRailRef}
              innerClassName="flex gap-2 pb-0.5" ariaLabel="档案分区标签">
              {sections.map((s) => (
                <button key={s.id} type="button" onClick={() => jumpTo(s.id)}
                  data-archive-tab={s.id}
                  aria-current={activeSection === s.id ? "true" : undefined}
                  className={`btn-hand shrink-0 px-3.5 py-1 text-sm ${
                    activeSection === s.id
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "bg-[var(--surface)]"}`}>
                  {s.label}
                </button>
              ))}
            </ScrollFade>
          </nav>

          <ArchiveSection id="archive-basic" title="基本信息" seed={friend.id}
            icon={<User size={19} />}>
            <div className="flex gap-4">
              {data.basic.avatarUrl ? (
                <button type="button" aria-label={`查看${friend.name}的生活照大图`}
                  data-lightbox-anchor={`archive-photo-avatar-${friend.id}`}
                  onClick={() => lightbox.open(photoGallery, Math.max(0, photoGallery.findIndex((g) => g.anchor === `archive-photo-avatar-${friend.id}`)))}
                  className="relative shrink-0 self-start cursor-zoom-in">
                  <Avatar friend={{ id: friend.id, name: friend.name, avatarUrl: data.basic.avatarUrl }} size={76} />
                  <ZoomBadge />
                </button>
              ) : (
                <div className="shrink-0 self-start">
                  <Avatar friend={friend} size={76} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-hand text-2xl">{data.basic.name}</span>
                  <RelationshipSticker friend={{ relationship: data.basic.relationship, blocked: data.basic.blocked }} className="-rotate-1" />
                </div>
                {data.basic.signature && (
                  <p className="font-hand text-base text-[var(--accent-deep)] mt-0.5">「{data.basic.signature}」</p>
                )}
                <TranslationToggle translation={data.basic.signatureTranslation} />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {data.basic.tags.map((t, i) => (
                    <span key={t} className="sticker text-[#5b4632]"
                      style={{ background: AVATAR_BG[(friend.id + i) % AVATAR_BG.length], transform: `rotate(${i % 2 ? 1.5 : -1.5}deg)` }}>
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            {data.basic.intro && (
              <ExpandableText text={data.basic.intro} className="mt-3 text-[15px]" />
            )}
            <TranslationToggle translation={data.basic.introTranslation} />
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-dashed border-[var(--border)] pt-4 sm:grid-cols-3">
              {[
                ["年龄", `${data.basic.age}岁`],
                ["性别", data.basic.gender],
                ["城市", data.basic.city],
                ["国家 / 地区", data.basic.country],
                ["职业", data.basic.occupation],
                ["加上好友", fullDate(data.basic.createdAt)],
                ["关系", RELATIONSHIP_LABEL[data.basic.relationship]],
                ["好感度", affection === null ? "—" : String(affection)],
                ["状态", data.basic.blocked
                  ? `已拉黑${data.basic.blockedAt ? `（${fullDate(data.basic.blockedAt)}）` : ""}`
                  : "正常"],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-[var(--dim)]">{label}</dt>
                  <dd className="mt-0.5 break-words font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </ArchiveSection>

          <ArchiveSection id="archive-appearance" title="形象基准原文" seed={friend.id + 1}
            icon={<ScanFace size={19} />}>
            {data.appearance.trim() ? (
              <>
                <div className="rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-3">
                  <ExpandableText text={data.appearance} limit={220} className="text-[15px]" />
                </div>
                <p className="mt-2 text-sm text-[var(--dim)]">
                  生成照片时以此为准：脸型、五官、发型发色基本不变，衣着随场景、季节和职业更换。
                </p>
              </>
            ) : (
              <p className="text-sm text-[var(--dim)] font-hand">还没有形象基准记录。</p>
            )}
          </ArchiveSection>

          <ArchiveSection id="archive-sheet" title="四宫格设定图" seed={friend.id + 2}
            icon={<Images size={19} />}>
            {data.sheetUrl ? (
              <figure className="polaroid mx-auto max-w-sm rotate-[0.5deg]">
                <button type="button" aria-label={`查看${friend.name}的四宫格设定图大图`}
                  data-lightbox-anchor="archive-sheet"
                  onClick={() => lightbox.open([{
                    src: data.sheetUrl!, alt: `${friend.name}的四宫格设定图`,
                    caption: `${friend.name} · 四宫格设定图`, anchor: "archive-sheet",
                    saveName: `${photoSaveBase(friend.name)}-设定图`,
                  }], 0)}
                  className="relative block w-full cursor-zoom-in">
                  <img src={data.sheetUrl} alt={`${friend.name}的四宫格设定图`}
                    loading="lazy" className="w-full rounded-[2px]" />
                  <ZoomBadge />
                </button>
                <figcaption className="font-hand text-[#7a6a52] mt-1 text-center">
                  正脸 · 侧脸 · 正面全身（不含头）· 背面全身（含发型）
                </figcaption>
              </figure>
            ) : (
              <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)] px-4 py-8 text-center text-[var(--dim)]">
                <Camera size={30} className="wiggle" />
                <p className="font-hand text-sm">设定图还在后台生成，稍等一会儿再来看看。</p>
              </div>
            )}
          </ArchiveSection>

          <ArchiveSection id="archive-photos" title="头像和全部照片" seed={friend.id + 3}
            icon={<Camera size={19} />}
            badge={<span className="sticker bg-[var(--surface2)] font-hand shrink-0">{data.photos.length} 张</span>}>
            {data.photos.length === 0 ? (
              <p className="text-sm text-[var(--dim)] font-hand">还没有照片，生活照冲洗好后会出现在这里。</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {data.photos.map((p, i) => (
                  <button key={p.id} type="button"
                    aria-label={`查看照片：${p.caption}`}
                    data-lightbox-anchor={`archive-photo-${p.id}`}
                    onClick={() => lightbox.open(photoGallery, i)}
                    className="relative aspect-square cursor-zoom-in overflow-hidden rounded-xl border-2 border-[var(--surface)] shadow-sm">
                    <img src={p.url} alt={p.caption} loading="lazy"
                      className="h-full w-full object-cover" />
                    <span className="absolute bottom-1 left-1 rounded-full bg-black/50 px-1.5 py-px text-[10px] leading-tight text-white">
                      {PHOTO_KIND_LABEL[p.kind]}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </ArchiveSection>

          <ArchiveSection id="archive-doc" title="完整设定文档" seed={friend.id + 4}
            icon={<FileText size={19} />}>
            <div className="divide-y divide-dashed divide-[var(--border)]">
              <DocField label="背景经历" text={data.doc.background} />
              <DocField label="性格详解" text={data.doc.personalityDetail} />
              <DocField label="日常习惯" text={data.doc.habits} />
              <DocField label="喜欢" text={data.doc.likes} />
              <DocField label="不喜欢" text={data.doc.dislikes} />
              <DocField label="说话风格" text={data.doc.speakingStyle} />
              <DocField label="口头禅" text={data.doc.catchphrase} />
              {data.doc.chatStyle && (
                <div className="py-3">
                  <h3 className="font-hand text-base text-[var(--accent-deep)]">打字风格</h3>
                  <p className="mt-1 font-hand text-[15px]">{data.doc.chatStyle.label}</p>
                  {data.doc.chatStyle.description && (
                    <ExpandableText text={data.doc.chatStyle.description} className="mt-1 text-[15px]" />
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {[
                      `单条约 ${data.doc.chatStyle.avgChars} 字`,
                      `连发倾向 ${Math.round(data.doc.chatStyle.burstiness * 100)}%`,
                      `打字速度 ${data.doc.chatStyle.typingCps} 字/秒`,
                      `条间停顿约 ${(data.doc.chatStyle.pauseMs / 1000).toFixed(1)} 秒`,
                      `开口前思考约 ${(data.doc.chatStyle.thinkMs / 1000).toFixed(1)} 秒`,
                    ].map((chip) => (
                      <span key={chip} className="sticker bg-[var(--surface2)]">{chip}</span>
                    ))}
                  </div>
                </div>
              )}
              <DocField label="当前状态" text={data.doc.currentState} />
              <DocField label="近期计划" text={data.doc.recentPlan} />
              <DocField label="与你的关系设定" text={data.doc.relationshipToUser} />
              {data.doc.seed && (
                <div className="py-3">
                  <h3 className="font-hand text-base text-[var(--accent-deep)]">人物种子</h3>
                  <dl className="mt-1.5 grid gap-x-4 gap-y-2 sm:grid-cols-2">
                    {[
                      ["性格基调", data.doc.seed.personality],
                      ["作息", data.doc.seed.rhythm],
                      ["发动态风格", data.doc.seed.postStyle],
                      ["近期烦恼主题", data.doc.seed.worry],
                    ].filter(([, v]) => (v ?? "").trim()).map(([label, value]) => (
                      <div key={label} className="min-w-0">
                        <dt className="text-xs text-[var(--dim)]">{label}</dt>
                        <dd className="mt-0.5 break-words text-[15px]">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
            </div>
          </ArchiveSection>

          <ArchiveSection id="archive-language" title="语言设定" seed={friend.id + 11}
            icon={<Languages size={19} />}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="sticker bg-[#dbe9f2] text-[#41657a] font-hand">
                <Languages size={12} />
                {data.language.chineseLevel === "native_first"
                  ? `主要说${data.language.nativeLanguage}`
                  : `${data.language.nativeLanguage} · ${data.language.levelLabel}`}
              </span>
              {data.language.manual && (
                <span className="sticker bg-[#f2d98c] text-[#5b4632] font-hand">主人设定</span>
              )}
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              {[
                ["母语", data.language.nativeLanguage],
                ["中文水平", data.language.levelLabel],
                ["语音语言", data.language.voiceLanguage],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-[var(--dim)]">{label}</dt>
                  <dd className="mt-0.5 break-words font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            {data.language.background && (
              <p className="mt-3 text-[15px] leading-relaxed">{data.language.background}</p>
            )}
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              {data.language.chineseLevel === "native"
                ? "聊天、朋友圈、评论和语音都用中文。"
                : data.language.chineseLevel === "fluent"
                  ? "聊天、朋友圈和评论用自然中文，偶尔夹母语词；语音说中文。"
                  : data.language.chineseLevel === "halting"
                    ? "聊天、朋友圈和评论用简单中文，偶尔语序小错、想不起词切母语或拼音，回复也更慢；语音说简单中文。"
                    : `聊天、朋友圈和评论主要用${data.language.nativeLanguage}，点「查看翻译」看中文；语音也说${data.language.nativeLanguage}。`}
            </p>
          </ArchiveSection>

          <ArchiveSection id="archive-affection" title="好感度与变更记录" seed={friend.id + 5}
            icon={<Heart size={19} />}>
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
              <div className="font-hand text-5xl leading-none">
                {affection === null ? "—" : affection}
                <span className="ml-1.5 text-base text-[var(--dim)]">好感度</span>
              </div>
              <div className="flex items-center gap-2 pb-1">
                <RelationshipSticker friend={{ relationship: data.basic.relationship, blocked: data.basic.blocked }} className="-rotate-1 shrink-0" />
                <span className="text-sm text-[var(--dim)]">{RELATIONSHIP_DESC[data.basic.relationship]}</span>
              </div>
            </div>
            <div className="mt-3.5 h-3 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface2)]"
              role="img" aria-label={`好感度 ${affection ?? 0}`}>
              <div className="h-full rounded-full bg-[var(--accent)] transition-all"
                style={{ width: `${Math.max(0, Math.min(100, ((affection ?? 0) / 120) * 100))}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-[var(--dim)]">
              <span className="whitespace-nowrap">0 拉黑</span>
              <span className="whitespace-nowrap">10 初识</span>
              <span className="whitespace-nowrap">50 朋友</span>
              <span className="whitespace-nowrap">100+ 死党</span>
            </div>
            {history.length === 0 ? (
              <p className="mt-4 text-sm text-[var(--dim)] font-hand">还没有好感度变更记录。</p>
            ) : (
              <>
                <ul className="mt-4 divide-y divide-dashed divide-[var(--border)] border-t border-dashed border-[var(--border)]">
                  {visibleHistory.map((h, i) => (
                    <li key={`${h.at}-${i}`} className="flex gap-3 py-2.5">
                      <span className={`sticker h-fit shrink-0 font-hand text-white ${h.delta >= 0 ? "bg-[var(--matcha)]" : "bg-[var(--stamp)]"}`}>
                        {h.delta >= 0 ? "+" : ""}{h.delta}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[15px] leading-relaxed">{h.reason}</p>
                        <p className="mt-0.5 text-xs text-[var(--dim)]">
                          {fullDate(h.at)} · 变为 {h.value}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
                {history.length > 12 && (
                  <button type="button" onClick={() => setHistoryExpanded((v) => !v)}
                    aria-expanded={historyExpanded}
                    className="btn-hand mt-3 bg-[var(--surface2)] px-4 py-1.5 text-sm">
                    {historyExpanded ? "收起记录" : `查看全部 ${history.length} 条记录`}
                  </button>
                )}
              </>
            )}
          </ArchiveSection>

          <ArchiveSection id="archive-voice" title="音色档案" seed={friend.id + 6}
            icon={<Volume2 size={19} />}>
            <VoiceArchiveBody friend={friend} data={data} toast={toast} />
          </ArchiveSection>

          <ArchiveSection id="archive-important" title="重要记忆" seed={friend.id + 10}
            icon={<Bookmark size={19} />}
            badge={<span className="sticker bg-[var(--surface2)] font-hand shrink-0">{data.importantMemories.length} 条</span>}>
            <ImportantMemoriesBody memories={data.importantMemories} />
          </ArchiveSection>

          <ArchiveSection id="archive-shared" title="共享记忆" seed={friend.id + 12}
            icon={<Users size={19} />}
            badge={<span className="sticker bg-[var(--surface2)] font-hand shrink-0">{data.sharedMemories.length} 条</span>}>
            <SharedMemoriesBody friend={friend} memories={data.sharedMemories} toast={toast} />
          </ArchiveSection>

          <ArchiveSection id="archive-memory" title="记忆摘要" seed={friend.id + 7}
            icon={<NotebookPen size={19} />}>
            {data.memorySummary.trim() ? (
              <ExpandableText text={data.memorySummary} limit={300} className="text-[15px]" />
            ) : (
              <p className="text-sm text-[var(--dim)] font-hand">
                还没有积累记忆摘要，聊得多了，TA会慢慢把你们的事记下来。
              </p>
            )}
          </ArchiveSection>

          <ArchiveSection id="archive-moments" title="全部朋友圈动态" seed={friend.id + 8}
            icon={<BookHeart size={19} />} collapsible defaultOpen={false}
            badge={<span className="sticker bg-[var(--surface2)] font-hand shrink-0">{data.moments.length} 条</span>}>
            {data.moments.length === 0 ? (
              <p className="text-sm text-[var(--dim)] font-hand">TA还没有发过动态。</p>
            ) : (
              <ul className="divide-y divide-dashed divide-[var(--border)]">
                {data.moments.map((m) => (
                  <li key={m.id} className="py-3.5 first:pt-0 last:pb-0">
                    <p className="text-xs text-[var(--dim)]">
                      {fullDate(m.createdAt)}{m.location ? ` · ${m.location}` : ""}
                      {` · ${m.likeCount} 个赞${m.userLiked ? "（你赞过）" : ""}`}
                    </p>
                    <ExpandableText text={m.text} className="mt-1 text-[15px]" />
                    <TranslationToggle translation={m.translationZh} />
                    {m.videoUrl && (
                      <VideoPlayer src={m.videoUrl} poster={m.videoPosterUrl}
                        label={`${friend.name}这条动态的视频`}
                        saveName={photoSaveBase(friend.name, m.createdAt)}
                        maxWidth={300} maxHeight={420} widthCap="calc(100vw - 96px)"
                        anchor={`archive-moment-${m.id}`} className="mt-2"
                        frameClassName="rounded-xl border-2 border-[var(--surface)] shadow-sm"
                        toast={toast}
                        onFullscreen={() => lightbox.open(momentGallery,
                          Math.max(0, momentGallery.findIndex((g) => g.anchor === `archive-moment-${m.id}`)))} />
                    )}
                    {m.photoUrl && (
                      <button type="button" aria-label={`查看${friend.name}这条动态的配图大图`}
                        data-lightbox-anchor={`archive-moment-${m.id}`}
                        onClick={() => lightbox.open(momentGallery, Math.max(0, momentGallery.findIndex((g) => g.anchor === `archive-moment-${m.id}`)))}
                        className="relative mt-2 block cursor-zoom-in">
                        <img src={m.photoUrl} alt={`${friend.name}分享的照片`} loading="lazy"
                          className="h-28 w-28 rounded-xl border-2 border-[var(--surface)] object-cover shadow-sm" />
                        <ZoomBadge />
                      </button>
                    )}
                    {m.comments.length > 0 && (
                      <ul className="mt-2 space-y-1 rounded-xl bg-[var(--surface2)] px-3 py-2 text-sm">
                        {m.comments.map((c, i) => (
                          <li key={i} className="break-words leading-relaxed">
                            <span className="font-hand text-[var(--accent-deep)]">
                              {c.author === "user" ? "我" : friend.name}：
                            </span>
                            {c.text}
                            <span className="ml-1.5 text-[11px] text-[var(--dim)]">{dayLabel(c.createdAt)}</span>
                            <TranslationToggle translation={c.translationZh} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </ArchiveSection>

          <ArchiveSection id="archive-chat" title="完整聊天记录" seed={friend.id + 9}
            icon={<MessageCircle size={19} />} collapsible
            badge={<span className="sticker bg-[var(--surface2)] font-hand shrink-0">{allMessages.length} 条</span>}>
            {allMessages.length === 0 ? (
              <p className="text-sm text-[var(--dim)] font-hand">你们还没有聊过天。</p>
            ) : (
              <>
                <div className="relative">
                  <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
                  <input type="search" aria-label="搜索聊天记录"
                    value={chatQuery}
                    onChange={(e) => { setChatQuery(e.target.value); setChatVisible(120); }}
                    placeholder="搜索聊天记录里的关键词…"
                    className="w-full rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] py-2 pl-10 pr-4 outline-none focus:border-[var(--accent)]" />
                </div>
                <p className="mt-2 text-sm text-[var(--dim)]">
                  {query
                    ? `筛出 ${filteredMessages.length} 条含「${chatQuery.trim()}」的记录`
                    : `共 ${allMessages.length} 条，从加上好友到现在`}
                </p>
                {hiddenEarlier > 0 && (
                  <button type="button" onClick={() => setChatVisible((v) => v + 200)}
                    className="btn-hand mt-3 w-full bg-[var(--surface2)] py-2 text-sm">
                    显示更早的记录（还有 {hiddenEarlier} 条）
                  </button>
                )}
                {filteredMessages.length === 0 ? (
                  <p className="mt-4 text-center text-sm text-[var(--dim)] font-hand">
                    没有找到含这个词的记录，换个词试试。
                  </p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {visibleMessages.map((m, i) => {
                      const mine = m.role === "user";
                      const prev = visibleMessages[i - 1];
                      const showDay = !prev
                        || new Date(m.createdAt).toDateString() !== new Date(prev.createdAt).toDateString();
                      return (
                        <div key={m.id}>
                          {showDay && (
                            <div className="my-3 text-center">
                              <span className="sticker bg-[var(--surface2)] font-hand">
                                {new Date(m.createdAt).toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "short" })}
                              </span>
                            </div>
                          )}
                          <div className={`flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
                            <p className="text-[11px] text-[var(--dim)]">
                              {mine ? "我" : friend.name} · {clock(m.createdAt)}
                              {m.rejected ? " · 被拒收" : ""}
                            </p>
                            {m.mediaType === "image" && m.mediaStatus === "ready" && m.mediaUrl && (
                              <button type="button"
                                aria-label={mine ? "查看我发的照片大图" : `查看${friend.name}发的照片大图`}
                                data-lightbox-anchor={`archive-message-${m.id}`}
                                onClick={() => lightbox.open(chatGallery, Math.max(0, chatGallery.findIndex((g) => g.anchor === `archive-message-${m.id}`)))}
                                className="relative block cursor-zoom-in">
                                <img src={m.mediaUrl} alt={m.mediaDesc || "聊天照片"} loading="lazy"
                                  className="max-h-[220px] w-[180px] max-w-[62vw] rounded-2xl border-2 border-[var(--surface)] object-cover shadow-sm" />
                                <ZoomBadge />
                              </button>
                            )}
                            {m.mediaType === "video" && m.mediaStatus === "ready" && m.mediaUrl && (
                              <VideoPlayer src={m.mediaUrl} poster={m.mediaPosterUrl}
                                label={mine ? "我发的视频" : `${friend.name}发的视频`}
                                saveName={photoSaveBase(mine ? "我" : friend.name, m.createdAt)}
                                maxWidth={220} maxHeight={300} widthCap="68vw"
                                anchor={`archive-message-${m.id}`}
                                frameClassName="rounded-2xl border-2 border-[var(--surface)] shadow-sm"
                                toast={toast}
                                onFullscreen={() => lightbox.open(chatGallery,
                                  Math.max(0, chatGallery.findIndex((g) => g.anchor === `archive-message-${m.id}`)))} />
                            )}
                            {m.mediaType === "voice" && m.mediaStatus === "ready" && (
                              <div className={`flex max-w-[82%] items-start gap-2 rounded-2xl px-3 py-2 text-sm leading-relaxed shadow-sm sm:max-w-[70%] ${
                                mine
                                  ? "rounded-br-md bg-[var(--accent)] text-[var(--on-accent)]"
                                  : "rounded-bl-md border border-[var(--border)] bg-[var(--paper)]"}`}>
                                <Volume2 size={16} className="mt-0.5 shrink-0" />
                                <span className="min-w-0 break-words">
                                  语音 {Math.max(1, Math.round(m.mediaDurationSec ?? 0))}″
                                  {(m.text || m.mediaDesc) ? `：${m.text || m.mediaDesc}` : ""}
                                </span>
                              </div>
                            )}
                            {m.mediaType && m.mediaStatus !== "ready" && (
                              <p className="rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--surface2)] px-3 py-2 text-sm text-[var(--dim)]">
                                {m.mediaType === "video" ? "视频" : m.mediaType === "voice" ? "语音" : "照片"}
                                {m.mediaStatus === "pending" ? "发送中…" : "没发出去"}
                                {m.mediaDesc ? `（${m.mediaDesc}）` : ""}
                              </p>
                            )}
                            {m.text && m.mediaType !== "voice" && (
                              <div className={`w-fit max-w-[82%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm leading-relaxed shadow-sm sm:max-w-[70%] ${
                                mine
                                  ? "rounded-br-md bg-[var(--accent)] text-[var(--on-accent)]"
                                  : "rounded-bl-md border border-[var(--border)] bg-[var(--paper)]"}`}>
                                {m.text}
                              </div>
                            )}
                            {!mine && (
                              <TranslationToggle translation={m.translationZh}
                                className="max-w-[82%] sm:max-w-[70%]" />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </ArchiveSection>

          <p className="mt-8 text-center font-hand text-[var(--dim)] -rotate-1">
            — {friend.name}的档案到此为止 —
          </p>
        </>
      )}
    </div>
  );
}

/* ---------------- settings ---------------- */

function Toggle({ label, desc, value, onChange, dataSfx }: {
  label: string; desc: string; value: boolean; onChange: (v: boolean) => void;
  dataSfx?: string;
}) {
  return (
    <div className="flex items-center gap-3 py-3.5">
      <div className="flex-1 min-w-0">
        <div className="font-hand text-lg leading-tight">{label}</div>
        <div className="text-sm text-[var(--dim)] mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <button type="button" role="switch" aria-checked={value} aria-label={label}
        data-sfx={dataSfx}
        onClick={() => onChange(!value)}
        className="relative w-14 h-8 rounded-full border-2 shrink-0 transition-colors"
        style={{
          borderColor: "color-mix(in srgb, var(--text) 60%, transparent)",
          background: value ? "var(--matcha)" : "var(--surface2)",
        }}>
        <span className="absolute top-1/2 -translate-y-1/2 rounded-full bg-[#fffaf0] shadow border border-black/10 transition-all"
          style={{ left: value ? "30px" : "4px", width: 22, height: 22 }} />
      </button>
    </div>
  );
}

function SettingsPage({ home, toast }: { home: Home; toast: (m: string) => void }) {
  const queryClient = useQueryClient();
  const [nickname, setNickname] = useState(home.settings.nickname);
  const [batchText, setBatchText] = useState(String(home.settings.friendBatchSize));
  useEffect(() => { setBatchText(String(home.settings.friendBatchSize)); }, [home.settings.friendBatchSize]);
  const [confirmReset, setConfirmReset] = useState(false);
  // Sound is a per-device preference (localStorage), so it lives
  // outside the owner's server settings — collaborators keep theirs.
  const [soundPrefs, setSoundPrefsState] = useState(getSoundPrefs);
  useEffect(() => { setNickname(home.settings.nickname); }, [home.settings.nickname]);

  const update = useMutation({
    mutationFn: (args: { foreignFriends?: boolean; proactive?: number; manualAffection?: boolean; showArchive?: boolean; recommendGender?: "" | "男" | "女"; friendBatchSize?: number; nickname?: string }) => api.updateSettings(args),
    // Optimistic: the switch/select flips on the tap and the server
    // write syncs behind it. Previously the control was bound
    // straight to server data, so it only moved after the mutation
    // plus a full home refetch — the ~1s lag. Only pool-affecting
    // settings (foreign/gender/batch archive or re-slice cards
    // server-side) still refresh home, in the background.
    onMutate: (args) => {
      const prev = queryClient.getQueryData<Home>(["home"]);
      if (prev) {
        queryClient.setQueryData<Home>(["home"], {
          ...prev,
          settings: { ...prev.settings, ...args },
        });
      }
      return { prev };
    },
    onSuccess: (_r, args) => {
      if (args.foreignFriends !== undefined
        || args.recommendGender !== undefined
        || args.friendBatchSize !== undefined) {
        queryClient.invalidateQueries({ queryKey: ["home"] });
      }
    },
    onError: (_e, _args, ctx) => {
      if (ctx?.prev) queryClient.setQueryData<Home>(["home"], ctx.prev);
      // A failed batch save must not leave the draft showing a
      // value the server never took.
      setBatchText(String(ctx?.prev?.settings.friendBatchSize
        ?? home.settings.friendBatchSize));
      toast("设置没保存成功，再试一次");
    },
  });
  const batchValue = Math.max(1, Math.min(30,
    Math.round(Number(batchText)) || home.settings.friendBatchSize));
  const commitBatch = (v: number) => {
    const n = Math.max(1, Math.min(30, Math.round(v) || home.settings.friendBatchSize));
    setBatchText(String(n));
    if (n !== home.settings.friendBatchSize) {
      update.mutate({ friendBatchSize: n });
      toast(`新好友批次已设为 ${n} 张`);
    }
  };
  const clearArchive = useMutation({
    mutationFn: () => api.clearArchive({}),
    onSuccess: (r) => {
      playSound(r.cleared ? "success" : "select");
      toast(r.cleared ? `已清理 ${r.cleared} 份归档资料` : "没有待清理的归档资料");
    },
    onError: () => toast("清理没成功，再试一次"),
  });
  const [exportOpen, setExportOpen] = useState(false);
  const reset = useMutation({
    mutationFn: () => api.resetAll({}),
    onSuccess: () => {
      setConfirmReset(false);
      playSound("success");
      toast("手帐已翻到全新一页");
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: () => toast("重置没成功，再试一次"),
  });

  return (
    <div className="page-in">
      <PageTitle title="我的手帐设置" sub="把这个小世界调成你喜欢的样子" seed={2} />

      <section className="paper-card relative p-5 pt-6">
        <Washi seed={5} className="-top-2.5 left-10" rotate={-4} />
        <h2 className="font-hand text-xl">交友范围</h2>
        <div className="divide-y divide-dashed divide-[var(--border)]">
          <Toggle label="开启国外好友"
            desc="开启后，添加好友时偶尔能刷到国外及港澳台的朋友；国外好友中文水平各不相同，有人流利、有人磕巴、有人主要说母语靠翻译交流。关闭时只刷到国内好友。"
            value={home.settings.foreignFriends}
            onChange={(v) => { update.mutate({ foreignFriends: v }); toast(v ? "已开启，下一叠卡片里可能有远方的朋友" : "已关闭，只刷国内好友"); }} />
          <div className="flex items-center gap-3 py-3.5">
            <div className="flex-1 min-w-0">
              <div className="font-hand text-lg leading-tight">新好友仅推荐性别</div>
              <div className="text-sm text-[var(--dim)] mt-0.5 leading-relaxed">
                选定后，添加好友只推荐该性别的新朋友，卡池里不符的卡片会逐步替换；自己创造的好友不受限制。
              </div>
            </div>
            <select aria-label="新好友仅推荐性别"
              value={home.settings.recommendGender}
              onChange={(e) => {
                const v = e.target.value as "" | "男" | "女";
                update.mutate({ recommendGender: v });
                toast(v ? `已设定，新好友只推荐${v}性` : "已取消性别限制");
              }}
              className="btn-hand shrink-0 bg-[var(--surface)] px-3.5 py-2 text-sm outline-none">
              <option value="">不限</option>
              <option value="男">男性</option>
              <option value="女">女性</option>
            </select>
          </div>
          <div className="py-3.5">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="font-hand text-lg leading-tight">新好友批次数量</div>
                <div className="text-sm text-[var(--dim)] mt-0.5 leading-relaxed">
                  添加好友时一叠卡片的数量，默认 10 张，可调 1–30 张。数量越大，后台预生成的卡片越多；调小后已经生成的多余卡片会留作后备，依次补进卡叠，不会白白丢弃。
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button type="button" aria-label="减少新好友批次数量"
                  disabled={batchValue <= 1}
                  onClick={() => commitBatch(batchValue - 1)}
                  className="btn-hand bg-[var(--surface)] w-9 h-9 flex items-center justify-center disabled:opacity-40">
                  <Minus size={16} />
                </button>
                <input {...FIELDS.updateSettings.friendBatchSize} type="number" inputMode="numeric"
                  aria-label="新好友批次数量"
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))}
                  onBlur={() => commitBatch(Number(batchText))}
                  onKeyDown={(e) => { if (e.key === "Enter") commitBatch(Number(batchText)); }}
                  className="w-14 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-2 py-1.5 text-center font-hand text-lg outline-none focus:border-[var(--accent)]" />
                <button type="button" aria-label="增加新好友批次数量"
                  disabled={batchValue >= 30}
                  onClick={() => commitBatch(batchValue + 1)}
                  className="btn-hand bg-[var(--surface)] w-9 h-9 flex items-center justify-center disabled:opacity-40">
                  <Plus size={16} />
                </button>
                <span className="text-sm text-[var(--dim)]">张</span>
              </div>
            </div>
            <div className="flex items-center gap-2.5 mt-2.5">
              <span className="text-xs text-[var(--dim)] w-4 text-center">1</span>
              <input {...FIELDS.updateSettings.friendBatchSize} type="range"
                aria-label="新好友批次数量滑杆"
                value={batchValue}
                onChange={(e) => setBatchText(e.target.value)}
                onPointerUp={(e) => commitBatch(Number(e.currentTarget.value))}
                onKeyUp={(e) => commitBatch(Number(e.currentTarget.value))}
                onBlur={(e) => commitBatch(Number(e.currentTarget.value))}
                className="flex-1 accent-[var(--accent)]" />
              <span className="text-xs text-[var(--dim)] w-6 text-center">30</span>
            </div>
          </div>
          <div className="flex items-center gap-3 py-3.5">
            <div className="flex-1 min-w-0">
              <div className="font-hand text-lg leading-tight">好友主动联系我</div>
              <div className="text-sm text-[var(--dim)] mt-0.5 leading-relaxed">
                朋友们会按自己的作息和性格，偶尔想起你、主动发来消息，不必等你先开口；你不在的时候发来的，打开应用就能看到未读。刚加上的陌生好友不会一上来打扰，聊熟了、关系越亲近越常想起你（情侣和主仆最勤）。
              </div>
            </div>
            <select aria-label="好友主动联系频率"
              value={home.settings.proactive}
              onChange={(e) => {
                const v = Number(e.target.value);
                update.mutate({ proactive: v });
                toast(v === 0 ? "已关闭，朋友们不会主动打扰"
                  : v === 1 ? "克制模式，朋友们偶尔才会来找你"
                    : v === 3 ? "热情模式，朋友们会更常想起你"
                      : "正常模式，朋友们会自然地来找你");
              }}
              className="btn-hand shrink-0 bg-[var(--surface)] px-3.5 py-2 text-sm outline-none">
              <option value={0}>关闭</option>
              <option value={1}>克制</option>
              <option value={2}>正常</option>
              <option value={3}>热情</option>
            </select>
          </div>
          <Toggle label="手动调整好感度/关系"
            desc="开启后，在每位好友的资料页面里可以手动修改好感度数值和关系类型（陌生人/初识/朋友/死党/情侣/前任/主仆；设为主仆后TA对你的要求言出必从），立即生效；关闭时资料页不显示调整入口，保持沉浸感。"
            value={home.settings.manualAffection}
            onChange={(v) => { update.mutate({ manualAffection: v }); toast(v ? "已开启，去好友资料页就能调整了" : "已关闭，回到沉浸模式"); }} />
          {home.isOwner && (
            <Toggle label="展示角色档案"
              desc="开启后，每位好友的主页会多一个「查看档案」按钮，可以翻看TA的完整设定、形象基准、四宫格设定图、全部照片、好感度记录、音色、记忆和完整聊天记录。档案只有你能看到；关闭后入口消失，回到沉浸模式。"
              value={home.settings.showArchive}
              onChange={(v) => { update.mutate({ showArchive: v }); toast(v ? "已开启，去好友主页就能查看档案了" : "已关闭，档案入口已隐藏"); }} />
          )}
        </div>
      </section>

      <section className="paper-card relative p-5 pt-6 mt-6">
        <Washi seed={6} className="-top-2.5 right-12" rotate={4} />
        <h2 className="font-hand text-xl">我的昵称</h2>
        <p className="text-sm text-[var(--dim)] mt-1">朋友们评论区里这样称呼你，俏皮提示里也会用到。</p>
        <form noValidate className="flex gap-2 mt-3" onSubmit={(e) => {
          e.preventDefault();
          if (!nickname.trim()) { toast("昵称不能为空"); return; }
          update.mutate({ nickname: nickname.trim() });
          toast("昵称已保存");
        }}>
          <input {...FIELDS.updateSettings.nickname} aria-label="我的昵称"
            value={nickname} onChange={(e) => setNickname(e.target.value)}
            className="flex-1 min-w-0 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-2 outline-none focus:border-[var(--accent)]" />
          <button type="submit" className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-5 py-2 shrink-0">保存</button>
        </form>
      </section>

      <section className="paper-card relative p-5 pt-6 mt-6">
        <Washi seed={8} className="-top-2.5 right-14" rotate={3} />
        <h2 className="font-hand text-xl flex items-center gap-2">
          <Volume2 size={19} className="text-[var(--accent)]" />音效
        </h2>
        <div className="divide-y divide-dashed divide-[var(--border)]">
          <Toggle label="开启音效" dataSfx="none"
            desc="点按、翻卡片、点赞、发送消息、好友通过申请，还有好友发来新消息、新动态时，都会有轻柔的手账风提示音；正在聊天时不会用通知音打扰你。"
            value={soundPrefs.enabled}
            onChange={(v) => {
              if (v) {
                setSoundPrefsState(setSoundPrefs({ enabled: true }));
                playSound("toggleOn", { force: true, fromGesture: true });
              } else {
                // One last soft note, then silence.
                playSound("toggleOff", { force: true, fromGesture: true });
                setSoundPrefsState(setSoundPrefs({ enabled: false }));
              }
            }} />
          <div className="flex items-center gap-3 py-3.5">
            <div className="flex-1 min-w-0">
              <div className="font-hand text-lg leading-tight">音效音量</div>
              <div className="text-sm text-[var(--dim)] mt-0.5 leading-relaxed">
                切换时会试听一下新消息提示音，选一个不吵的档位。
              </div>
            </div>
            <select aria-label="音效音量" data-sfx="none"
              value={soundPrefs.volume}
              disabled={!soundPrefs.enabled}
              onChange={(e) => {
                const volume = Number(e.target.value) as SoundVolume;
                setSoundPrefsState(setSoundPrefs({ volume }));
                playSound("notify", { force: true, fromGesture: true });
              }}
              className="btn-hand shrink-0 bg-[var(--surface)] px-3.5 py-2 text-sm outline-none disabled:opacity-50">
              <option value={0}>轻柔</option>
              <option value={1}>正常</option>
              <option value={2}>响亮</option>
            </select>
            <button type="button" data-sfx="none" disabled={!soundPrefs.enabled}
              aria-label="试听音效"
              onClick={() => {
                playSound("notify", { force: true, fromGesture: true });
                window.setTimeout(
                  () => playSound("like", { force: true, fromGesture: true }), 520);
              }}
              className="btn-hand shrink-0 bg-[var(--surface2)] px-3.5 py-2 text-sm disabled:opacity-50">
              试听
            </button>
          </div>
        </div>
      </section>

      <section className="paper-card relative p-5 pt-6 mt-6">
        <Washi seed={7} className="-top-2.5 left-14" rotate={-3} />
        <h2 className="font-hand text-xl">数据管理</h2>
        <div className="flex flex-wrap gap-3 mt-4">
          {home.isOwner && (
            <button type="button" aria-expanded={exportOpen}
              onClick={() => setExportOpen((v) => !v)}
              className="btn-hand bg-[var(--sky)] text-white px-4 py-2 inline-flex items-center gap-1.5 text-sm">
              <Package size={15} />导出全部数据
            </button>
          )}
          <button type="button" onClick={() => clearArchive.mutate()} disabled={clearArchive.isPending}
            className="btn-hand bg-[var(--surface2)] px-4 py-2 inline-flex items-center gap-1.5 text-sm">
            <Eraser size={15} />清理归档资料
          </button>
          {!confirmReset ? (
            <button type="button" onClick={() => setConfirmReset(true)}
              className="btn-hand bg-[var(--surface2)] px-4 py-2 inline-flex items-center gap-1.5 text-sm text-[var(--stamp)]">
              <Trash2 size={15} />清空重来
            </button>
          ) : (
            <button type="button" onClick={() => reset.mutate()} disabled={reset.isPending}
              className="btn-hand bg-[var(--stamp)] text-white px-4 py-2 text-sm">
              {reset.isPending ? "清空中…" : "确认清空？所有好友和聊天都会消失"}
            </button>
          )}
        </div>
        {exportOpen && home.isOwner && (
          <div className="mt-4">
            <ExportPanel
              buttonLabel="打包全部好友档案"
              promptLabel="全部角色档案"
              load={() => api.getAllExportData({})}
              toast={toast} />
            <p className="mt-2 text-sm text-[var(--dim)] leading-relaxed">
              AI 友好压缩包：每位好友一个文件夹（character.json 含设定、重要记忆、共享记忆、聊天记录，
              媒体以相对路径引用）+ 设定图/头像/全部照片 + 语音 + 视频。
              打包后复制提示词发到 Muse 主对话框获取文件，也可以直接下载 zip。
            </p>
          </div>
        )}
      </section>

      <p className="text-center font-hand text-[var(--dim)] mt-8 rotate-[-1deg]">
        这本手帐里的朋友们，都有自己的生活 ✿
      </p>
    </div>
  );
}

/* ---------------- main app ---------------- */

type Tab = "moments" | "friends" | "messages" | "settings";

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("moments");
  const [deckOpen, setDeckOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [restoreJobId, setRestoreJobId] = useState<number | null>(null);
  const createOpenRef = useRef(false);
  createOpenRef.current = createOpen;
  const [chatId, setChatId] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<number | null>(null);
  // Character archive overlays the profile it was opened from, so
  // closing it lands back on that friend's page.
  const [archiveId, setArchiveId] = useState<number | null>(null);
  const [focusMoment, setFocusMoment] = useState<{ id: number; nonce: number } | null>(null);
  // When a profile is opened from inside a chat, returning goes back to
  // that chat with its message scroll position (and draft) restored.
  const [profileReturnChatId, setProfileReturnChatId] = useState<number | null>(null);
  const chatRestoreRef = useRef<{ friendId: number; scrollTop: number; draft: string } | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  // Global delegated UI sounds (buttons, switches, sliders…).
  useEffect(() => installGlobalSounds(), []);
  // Stable identity: memoized moment cards take toast as a prop, and
  // a fresh closure per render would re-render the whole feed on
  // every local state change (toast, tab-bar hide, scroll flags).
  const toast = useCallback((msg: string) => {
    // Failure / validation toasts get the soft error thud; other
    // toasts stay silent here because their action already sounded
    // (click, toggle, notify watcher, completion chime…).
    if (/没成功|没发出去|没开始|没加上|没恢复|没移走|没完成|没打开|不能为空|太大了|格式不支持|只能发送|先写|先描述|先说说|先在设置|最多|太短|不支持录音|麦克风没开|没有图片|不让直接读|翻完啦|还没打好|检查一下|再试一次|没能确认|小状况|失败|打不开|还不能|无法|不存在|上限|16-80|一次发一张|这里放一张|正在填写|还在合成|已经在创造中/.test(msg)) {
      playSound("error");
    }
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(""), 4200);
  }, []);
  // Live moments arrive unread and stay out of the feed until the
  // user chooses to look (banner / pill / tab), so a friend posting
  // never shoves the reading position around mid-browse, mid-comment
  // or mid-photo. Revealed ids render immediately; the server flag
  // is cleared in the background.
  const [revealedIds, setRevealedIds] = useState<Set<number>>(new Set());
  const [highlightMoment, setHighlightMoment] = useState<{ id: number; nonce: number } | null>(null);
  const [catchUpDone, setCatchUpDone] = useState(false);
  const [feedScrolled, setFeedScrolled] = useState(false);
  // Bottom tab bar auto-hide: scrolling down a stretch slides it
  // away (fade + sink), any upward scroll brings it straight back.
  const [navHidden, setNavHidden] = useState(false);
  const navScrollRef = useRef({
    lastTop: 0, down: 0, up: 0, hidden: false, viewKey: "", suppressUntil: 0,
  });
  const viewRef = useRef({ tab, overlay: false, chatId: null as number | null });
  viewRef.current = { tab, overlay: chatId !== null || profileId !== null || deckOpen || createOpen, chatId };
  // Any page switch lands with the tab bar visible and resets the
  // scroll baseline here, at switch time — not on the next scroll
  // event, which may be the user's first real scroll (when the
  // switch itself produced no scroll event, e.g. top -> top).
  useEffect(() => {
    const s = navScrollRef.current;
    s.viewKey = `${tab}:${chatId !== null || profileId !== null || deckOpen || createOpen}`;
    s.lastTop = mainRef.current?.scrollTop ?? 0;
    s.down = 0; s.up = 0;
    s.suppressUntil = performance.now() + 700;
    if (s.hidden) { s.hidden = false; setNavHidden(false); }
  }, [tab, chatId, profileId, archiveId, deckOpen, createOpen]);
  const revealNewMoments = useCallback((ids: number[], highlight = false) => {
    if (ids.length === 0) return;
    setRevealedIds((prev) => new Set([...prev, ...ids]));
    const first = ids[0];
    if (highlight && first !== undefined) setHighlightMoment({ id: first, nonce: Date.now() });
    api.markMomentsSeen({ momentIds: ids })
      .then(() => queryClient.invalidateQueries({ queryKey: ["home"] }))
      .catch(() => undefined);
  }, [queryClient]);
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const setHidden = (hidden: boolean) => {
      const s = navScrollRef.current;
      if (s.hidden === hidden) return;
      s.hidden = hidden;
      setNavHidden(hidden);
    };
    const onScroll = () => {
      const top = el.scrollTop;
      setFeedScrolled(top > 240);
      const s = navScrollRef.current;
      const view = viewRef.current;
      const viewKey = `${view.tab}:${view.overlay}`;
      const now = performance.now();
      // Page switch / entering or leaving a secondary page: the
      // scroll jump that follows (top reset, position restore,
      // highlight scroll) is programmatic, not the user browsing —
      // always land with the bar visible and ignore that movement.
      if (viewKey !== s.viewKey) {
        s.viewKey = viewKey;
        s.lastTop = top;
        s.down = 0; s.up = 0;
        s.suppressUntil = now + 700;
        setHidden(false);
        return;
      }
      const delta = top - s.lastTop;
      s.lastTop = top;
      // Near the top (or on a secondary page, which has no bar)
      // the bar is always shown.
      if (view.overlay || top <= 48) {
        s.down = 0; s.up = 0;
        setHidden(false);
        return;
      }
      if (now < s.suppressUntil) { s.down = 0; return; }
      if (delta > 0) {
        s.down += delta; s.up = 0;
        // Hide only after a real downward stretch past the header
        // zone, so small adjustments never make the bar vanish.
        if (top > 96 && s.down >= 56) setHidden(true);
      } else if (delta < 0) {
        s.up += -delta; s.down = 0;
        // Upward intent shows it immediately (6px just filters
        // jitter / rubber-band noise).
        if (s.up >= 6) setHidden(false);
      }
    };
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  const home = useQuery({
    queryKey: ["home"],
    queryFn: () => api.getHome({}),
    refetchInterval: (query) =>
      query.state.data?.applications.some((a) => a.status === "pending") ? 4000 : false,
  });
  const data = home.data;

  // First-open generation: single-flight (module scope) plus a
  // poll, because losing the server-side claim race returns
  // immediately with created=0 while the winner is still
  // generating — keep refreshing home until bootstrapped flips,
  // and re-ask bootstrap each tick (a cheap no-op while claimed;
  // it also reclaims if the winner crashed). A hard failure stops
  // the auto-retry and waits for the manual retry button, so a
  // broken generation is not re-billed every few seconds. Once
  // bootstrapped, this never runs again — deleting every friend
  // does not regenerate anyone.
  const [bootstrapFailed, setBootstrapFailed] = useState(false);
  const runBootstrap = useCallback(() => {
    if (bootstrapFlight) return;
    setBootstrapFailed(false);
    bootstrapFlight = api.bootstrap({})
      .then(() => queryClient.invalidateQueries({ queryKey: ["home"] }))
      .catch(() => setBootstrapFailed(true))
      .finally(() => { bootstrapFlight = null; });
  }, [queryClient]);
  useEffect(() => {
    if (!data || data.bootstrapped || bootstrapFailed) return;
    runBootstrap();
    const timer = window.setInterval(() => {
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      runBootstrap();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [data?.bootstrapped, bootstrapFailed, runBootstrap, queryClient]); // eslint-disable-line react-hooks/exhaustive-deps

  // One-time-per-open data repair (owner only; silently skipped for
  // collaborators): stranger relations, false-acquaintance openers,
  // name mismatches, and [xxx的照片] placeholders turned into real photos.
  const repairRef = useRef(false);
  useEffect(() => {
    if (repairRef.current) return;
    repairRef.current = true;
    api.repairStrangerRelations({})
      .then((r) => {
        if (r.charactersFixed + r.greetingsRemoved + r.greetingsRewritten
          + r.followUpsRemoved + r.memoriesCleaned + r.placeholdersFixed > 0) {
          queryClient.invalidateQueries({ queryKey: ["home"] });
          queryClient.invalidateQueries({ queryKey: ["chat"] });
        }
      })
      .catch(() => undefined);
  }, [queryClient]);

  // Legacy export packages (packed before workspace
  // materialization) get their file body restored automatically:
  // the browser can read the in-app blob URL, slices the same zip
  // into 512KB chunks and sends them back; the server then writes
  // the real file into the Muse workspace — no repacking, same
  // export id.
  const exportRestoreRef = useRef(false);
  useEffect(() => {
    if (!data?.isOwner || exportRestoreRef.current) return;
    exportRestoreRef.current = true;
    void (async () => {
      try {
        const { tasks } = await api.getExportRestoreTasks({});
        let restored = 0;
        for (const task of tasks) {
          try {
            const res = await fetch(task.downloadUrl);
            if (!res.ok) continue;
            const bytes = new Uint8Array(await res.arrayBuffer());
            if (bytes.byteLength !== task.sizeBytes) continue;
            const indexes = Array.from(
              { length: task.chunkCount }, (_, i) => i);
            let cursor = 0;
            const worker = async () => {
              while (cursor < indexes.length) {
                const index = indexes[cursor++] as number;
                const slice = bytes.slice(
                  index * task.chunkSizeBytes,
                  Math.min(bytes.byteLength,
                    (index + 1) * task.chunkSizeBytes));
                const dataBase64 = bytesToBase64(slice);
                let lastError: unknown = null;
                for (let attempt = 0; attempt < 3; attempt++) {
                  try {
                    await api.uploadExportRestoreChunk({
                      exportId: task.exportId, index, dataBase64,
                    });
                    lastError = null;
                    break;
                  } catch (e) { lastError = e; }
                }
                if (lastError) throw lastError;
              }
            };
            await Promise.all([worker(), worker(), worker()]);
            await api.finishExportRestore({ exportId: task.exportId });
            restored++;
          } catch { /* retry next open */ }
        }
        if (restored > 0) toast("导出包文件已恢复到 Muse 工作区，可以把导出ID发给 Muse 了");
      } catch { /* silent: retry next open */ }
    })();
  }, [data?.isOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  // Backfill typing-style profiles for friends created before they
  // existed (idempotent; a no-op once everyone has one).
  const chatStylesRef = useRef(false);
  useEffect(() => {
    if (chatStylesRef.current) return;
    chatStylesRef.current = true;
    api.ensureChatStyles({}).catch(() => undefined);
    // Language tiers for friends/cards created before they existed.
    api.ensureLanguageProfiles({})
      .then((r) => {
        if (r.filled + r.cardsFilled > 0) {
          queryClient.invalidateQueries({ queryKey: ["home"] });
        }
      })
      .catch(() => undefined);
    // Fixed voice per friend, assigned once from image/personality.
    api.ensureVoices({}).catch(() => undefined);
    // Backfill important memories from existing summaries + chat
    // history, two friends per call until everyone is done.
    void (async () => {
      for (let i = 0; i < 10; i++) {
        try {
          const r = await api.ensureImportantMemories({});
          if (r.remaining <= 0) break;
        } catch {
          break;
        }
      }
    })();
  }, []);

  // Async comment replies: materialize due ones on open (offline
  // replies land with their due-time stamp) and keep checking while
  // the app stays open, so a reply arriving mid-visit badges + toasts.
  useEffect(() => {
    if (!data?.bootstrapped) return;
    let cancelled = false;
    const check = () => {
      api.checkCommentReplies({})
        .then((r) => {
          if (cancelled || r.newReplies === 0) return;
          queryClient.invalidateQueries({ queryKey: ["home"] });
          toast(r.fromNames.length === 1
            ? `${r.fromNames[0]} 回复了你的评论`
            : `有 ${r.newReplies} 条评论回复到了`);
        })
        .catch(() => undefined);
    };
    check();
    const timer = window.setInterval(check, 60_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [data?.bootstrapped]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pending friend applications: generate accepted profiles in the
  // background during the wait, flip to accepted/rejected when due.
  const hasPendingApps = !!data?.applications.some((a) => a.status === "pending");
  useEffect(() => {
    if (!hasPendingApps) return;
    let cancelled = false;
    let running = false;
    const process = async () => {
      if (running) return;
      running = true;
      try {
        await api.processApplications({});
        if (!cancelled) queryClient.invalidateQueries({ queryKey: ["home"] });
      } catch { /* next tick retries */ } finally {
        running = false;
      }
    };
    void process();
    const timer = window.setInterval(() => { void process(); }, 12_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [hasPendingApps]); // eslint-disable-line react-hooks/exhaustive-deps

  // Creation jobs （创造好友）: drive the durable background job while
  // the app is open, wherever the owner has wandered. Leaving the
  // create page or closing the app loses nothing — the job row holds
  // the draft and resumes on next open; completion toasts here (the
  // create page itself auto-navigates if it is still open).
  const creationJobsQuery = useQuery({
    queryKey: ["creation-jobs"],
    queryFn: () => api.getCreationJobs({}),
    enabled: !!data?.isOwner,
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs ?? [];
      return jobs.some((j) => j.status === "pending" || j.status === "running")
        ? 4000 : 20000;
    },
  });
  const creationJobsList = creationJobsQuery.data?.jobs ?? [];
  const activeCreationJob = creationJobsList.find(
    (j) => j.status === "pending" || j.status === "running");
  const failedCreationJob = creationJobsList.find((j) => j.status === "failed");
  const hasActiveCreation = !!activeCreationJob;
  useEffect(() => {
    if (!hasActiveCreation) return;
    let cancelled = false;
    let running = false;
    const process = async () => {
      if (running) return;
      running = true;
      try {
        const r = await api.processCreationJobs({});
        if (cancelled) return;
        queryClient.invalidateQueries({ queryKey: ["creation-jobs"] });
        if (r.done) {
          queryClient.invalidateQueries({ queryKey: ["home"] });
          if (!createOpenRef.current) {
            playSound("createDone");
            toast(`${r.done.name}已经加入好友列表啦，去好友里看看TA吧`);
            void api.dismissCreationJob({ jobId: r.done.jobId })
              .catch(() => undefined)
              .finally(() => queryClient.invalidateQueries({ queryKey: ["creation-jobs"] }));
          }
        } else if (r.failed && !createOpenRef.current) {
          toast(`「${r.failed.name}」创造没成功，档案保存着，点横幅可以重试或恢复修改`);
        }
      } catch { /* next tick retries; the job row is durable */ } finally {
        running = false;
      }
    };
    void process();
    const timer = window.setInterval(() => { void process(); }, 6000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [hasActiveCreation]); // eslint-disable-line react-hooks/exhaustive-deps
  // Elapsed ticker for the creation banner.
  const [bannerNow, setBannerNow] = useState(() => Date.now());
  useEffect(() => {
    if (!hasActiveCreation) return;
    const timer = window.setInterval(() => setBannerNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveCreation]);

  // Delayed replies (friend was asleep/busy) land when due; the
  // same check heals any reply dropped by a race.
  useEffect(() => {
    if (!data?.bootstrapped) return;
    let cancelled = false;
    const check = () => {
      api.checkPendingReplies({})
        .then((r) => {
          if (cancelled || r.replied === 0) return;
          queryClient.invalidateQueries({ queryKey: ["home"] });
          queryClient.invalidateQueries({ queryKey: ["chat"] });
          toast(r.names.length === 1
            ? `${r.names[0]} 回你消息了`
            : `有 ${r.replied} 位好友回你消息了`);
        })
        .catch(() => undefined);
    };
    check();
    const timer = window.setInterval(check, 30_000);
    const onVisible = () => { if (!document.hidden) check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [data?.bootstrapped]); // eslint-disable-line react-hooks/exhaustive-deps

  // Character sheets generate quietly in the background (internal
  // identity reference, never shown); capped per session so a
  // failing generation cannot loop forever.
  const sheetAttemptsRef = useRef(0);
  const sheetsMissing = data?.sheetsMissing ?? 0;
  useEffect(() => {
    if (sheetsMissing === 0 || sheetAttemptsRef.current >= 20) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      sheetAttemptsRef.current += 1;
      api.ensureCharacterSheets({})
        .then(() => { if (!cancelled) queryClient.invalidateQueries({ queryKey: ["home"] }); })
        .catch(() => undefined);
    }, 4000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [sheetsMissing]); // eslint-disable-line react-hooks/exhaustive-deps

  const catchUpRef = useRef(false);
  useEffect(() => {
    if (data?.bootstrapped && !catchUpRef.current) {
      catchUpRef.current = true;
      api.catchUp({})
        .then((r) => {
          if (r.newMoments > 0 || r.proactiveCount > 0) {
            queryClient.invalidateQueries({ queryKey: ["home"] });
          }
          if (r.newMoments > 0) {
            toast(`你不在的时候，朋友们发了 ${r.newMoments} 条新动态`);
          }
          if (r.proactiveNames.length === 1) {
            toast(`${r.proactiveNames[0]} 给你发了消息`);
          } else if (r.proactiveNames.length > 1) {
            toast(`${r.proactiveNames.join("、")} 给你发了消息`);
          }
        })
        .catch(() => undefined)
        .finally(() => setCatchUpDone(true));
    }
  }, [data?.bootstrapped]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live moments: while the app stays open, check once a minute
  // whether a friend is due to post (server-side cadence per friend,
  // global cooldown). Starts only after the on-open catch-up, so the
  // offline gap is measured before "last open" starts moving. A new
  // moment auto-reveals only when the user is sitting at the top of
  // the feed doing nothing else; otherwise the banner/pill/badge
  // announce it and the feed does not move under them.
  useEffect(() => {
    if (!data?.bootstrapped || !catchUpDone) return;
    let cancelled = false;
    let checking = false;
    const check = async () => {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const r = await api.checkLiveMoments({});
        if (cancelled) return;
        if (r.proactiveFrom) {
          // A friend messaged first: badge via home, refresh their
          // chat if it is open, toast only when not already there.
          await queryClient.invalidateQueries({ queryKey: ["home"] });
          if (r.proactiveId !== null) {
            queryClient.invalidateQueries({ queryKey: ["chat", r.proactiveId] });
          }
          if (viewRef.current.chatId !== r.proactiveId) {
            toast(`${r.proactiveFrom} 给你发了消息`);
          }
          if (cancelled) return;
        }
        if (r.newMoments === 0) {
          // A moment may have been posted via another tab/device:
          // sync the pending prompt without disturbing the feed.
          const known = queryClient.getQueryData<Home>(["home"])
            ?.moments.filter((m) => m.isNew).length ?? 0;
          if (r.pendingNew !== known) {
            await queryClient.invalidateQueries({ queryKey: ["home"] });
          }
          return;
        }
        await queryClient.invalidateQueries({ queryKey: ["home"] });
        if (cancelled) return;
        const fresh = queryClient.getQueryData<Home>(["home"]);
        const pending = (fresh?.moments ?? []).filter((m) => m.isNew);
        const view = viewRef.current;
        const lightboxOpen = !!document.querySelector('[role="dialog"][aria-modal="true"]');
        const typing = document.activeElement instanceof HTMLInputElement
          || document.activeElement instanceof HTMLTextAreaElement;
        const atFeedTop = view.tab === "moments" && !view.overlay
          && (mainRef.current?.scrollTop ?? 0) < 140;
        const who = r.fromNames[0] ?? "好友";
        if (pending.length > 0 && atFeedTop && !lightboxOpen && !typing) {
          revealNewMoments(pending.map((m) => m.id));
          toast(`${who} 刚发了条新动态`);
        } else if (view.tab !== "moments" || view.overlay) {
          toast(`${who} 刚发了条新动态，点朋友圈看看`);
        }
        // On the feed but scrolled down / commenting / viewing a
        // photo: the pill and banner announce it, nothing jumps.
      } catch {
        // Next minute's check retries; pacing lives server-side.
      } finally {
        checking = false;
      }
    };
    void check();
    const timer = window.setInterval(() => { void check(); }, 60_000);
    const onVisible = () => { if (!document.hidden) void check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [data?.bootstrapped, catchUpDone]); // eslint-disable-line react-hooks/exhaustive-deps

  // idle background work: refill card pool toward the batch size
  // setting + generate missing photos one by one
  const bgRunning = useRef(false);
  const poolCount = data?.pool.length ?? 0;
  const batchSize = data?.settings.friendBatchSize ?? 10;
  const bootstrapped = data?.bootstrapped ?? false;
  // A live moment's photo (or a new friend's avatar) can become
  // pending long after the pool filled: wake the idle loop for it.
  const hasPendingPhotos = !!data && (
    data.moments.some((m) => m.photoPending)
    || data.friends.some((f) => !f.avatarUrl)
    || data.pool.some((c) => !c.photoUrl));
  useEffect(() => {
    if (!bootstrapped || bgRunning.current) return;
    bgRunning.current = true;
    let cancelled = false;
    (async () => {
      for (let i = 0; i < 90 && !cancelled; i++) {
        try {
          const refill = await api.refillPool({});
          const photo = await api.ensurePhotos({});
          queryClient.invalidateQueries({ queryKey: ["home"] });
          if (refill.poolCount >= refill.targetCount && refill.preparingCount === 0 && photo.remaining === 0) break;
          if (refill.added === 0 && photo.done === null && photo.remaining > 0) {
            await new Promise((r) => setTimeout(r, 20000)); // generation hiccup: back off
          } else {
            await new Promise((r) => setTimeout(r, 700));
          }
        } catch {
          await new Promise((r) => setTimeout(r, 15000));
        }
      }
      bgRunning.current = false;
    })();
    return () => { cancelled = true; bgRunning.current = false; };
  }, [bootstrapped, poolCount < batchSize, hasPendingPhotos]); // eslint-disable-line react-hooks/exhaustive-deps

  // Arrival sounds, derived from home-data transitions so every
  // path (proactive, delayed reply, live moment, comment reply,
  // application decision, another tab) sounds exactly once. The
  // first ready snapshot is the baseline — opening the app never
  // replays sounds for things that arrived while away (and audio
  // is still locked then anyway). One sound per update, by
  // priority, so simultaneous arrivals never pile up. A new
  // message only notifies when it is not the chat on screen.
  const soundSnapshotRef = useRef<{
    ready: boolean;
    unread: Map<number, number>;
    apps: Map<number, string>;
    newMomentIds: Set<number>;
    commentReplies: number;
  } | null>(null);
  useEffect(() => {
    if (!data) return;
    const snap = {
      ready: data.bootstrapped,
      unread: new Map(data.friends.map((f) => [f.id, f.unread])),
      apps: new Map(data.applications.map((a) => [a.id, a.status])),
      newMomentIds: new Set(
        data.moments.filter((m) => m.isNew).map((m) => m.id)),
      commentReplies: data.unreadCommentReplies,
    };
    const prev = soundSnapshotRef.current;
    soundSnapshotRef.current = snap;
    if (!prev || !prev.ready || !data.bootstrapped) return;
    let accepted = false;
    let rejected = false;
    let appFailed = false;
    for (const a of data.applications) {
      if (prev.apps.get(a.id) !== "pending") continue;
      if (a.status === "accepted") accepted = true;
      else if (a.status === "rejected") rejected = true;
      else if (a.status === "failed") appFailed = true;
    }
    const unreadUp = data.friends.some((f) =>
      f.id !== viewRef.current.chatId
      && f.unread > (prev.unread.get(f.id) ?? 0));
    const replyUp = data.unreadCommentReplies > prev.commentReplies;
    const momentUp = data.moments.some(
      (m) => m.isNew && !prev.newMomentIds.has(m.id));
    if (accepted) playSound("accepted");
    else if (rejected) playSound("rejected");
    else if (appFailed) playSound("error");
    else if (unreadUp) playSound("notify");
    else if (replyUp) playSound("reply");
    else if (momentUp) playSound("moment");
  }, [data]);

  // First-open friends finishing generation while the user waits.
  const prevBootstrappedRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!data) return;
    if (prevBootstrappedRef.current === false && data.bootstrapped) {
      playSound("success");
    }
    prevBootstrappedRef.current = data.bootstrapped;
  }, [data]);

  const friendById = useMemo(() => new Map((data?.friends ?? []).map((f) => [f.id, f])), [data]);
  const pendingNewMoments = (data?.moments ?? []).filter((m) => m.isNew && !revealedIds.has(m.id));
  const visibleMoments = useMemo(
    () => (data?.moments ?? []).filter((m) => !m.isNew || revealedIds.has(m.id)),
    [data, revealedIds]);
  // Stable gallery identity for memoized moment cards.
  const feedGallery = useMemo<LightboxItem[]>(() => visibleMoments
    .filter((x) => x.photoUrl || x.videoUrl).map((x) => {
      const f = friendById.get(x.characterId);
      return {
        id: x.id, src: (x.videoUrl ?? x.photoUrl)!,
        kind: x.videoUrl ? "video" as const : "image" as const,
        poster: x.videoPosterUrl,
        alt: `${f?.name ?? "好友"}分享的${x.videoUrl ? "视频" : "照片"}`,
        caption: `${f?.name ?? "好友"} · ${x.location || f?.city || ""}`,
        anchor: `moment-${x.id}`,
        saveName: photoSaveBase(f?.name ?? "好友", x.createdAt),
      };
    }), [visibleMoments, friendById]);
  const pendingNewNames = [...new Set(pendingNewMoments.flatMap((m) => {
    const name = friendById.get(m.characterId)?.name;
    return name ? [name] : [];
  }))];
  const unreadTotal = (data?.friends ?? []).reduce((s, f) => s + f.unread, 0);
  const chatFriend = chatId !== null ? friendById.get(chatId) : undefined;
  const profileFriend = profileId !== null ? friendById.get(profileId) : undefined;
  const archiveFriend = archiveId !== null ? friendById.get(archiveId) : undefined;

  const inOverlay = !!(chatFriend || profileFriend || archiveFriend || deckOpen || createOpen);
  // Scroll memory: entering a secondary page starts it at the top
  // (chat excepted — its list positions itself), and returning to
  // a primary page restores where the user left it. The archive
  // additionally remembers the profile position underneath it.
  const primaryScrollRef = useRef(0);
  const archiveReturnScrollRef = useRef(0);
  const enterSecondary = useCallback((scrollTop = true) => {
    if (!inOverlay && mainRef.current) {
      primaryScrollRef.current = mainRef.current.scrollTop;
    }
    if (scrollTop) requestAnimationFrame(scrollAppToTop);
  }, [inOverlay]);
  const exitToPrimary = () => {
    requestAnimationFrame(() => {
      mainRef.current?.scrollTo(
        { top: primaryScrollRef.current, behavior: "auto" });
    });
  };
  const openChat = (id: number) => {
    enterSecondary(false);
    chatRestoreRef.current = null;
    setFocusMoment(null); setHighlightMoment(null);
    setProfileReturnChatId(null); setProfileId(null); setArchiveId(null); setDeckOpen(false); setChatId(id);
  };
  const closeChat = () => { setChatId(null); exitToPrimary(); };
  // Stable while on a primary page, so memoized moment cards do
  // not re-render on unrelated App state changes.
  const openProfile = useCallback((id: number) => {
    enterSecondary();
    chatRestoreRef.current = null;
    setFocusMoment(null); setHighlightMoment(null);
    setProfileReturnChatId(null); setChatId(null); setArchiveId(null); setProfileId(id);
  }, [enterSecondary]);
  const openProfileFromChat = (id: number, scrollTop: number, draft: string) => {
    enterSecondary();
    chatRestoreRef.current = { friendId: id, scrollTop, draft };
    setProfileReturnChatId(id); setChatId(null); setProfileId(id);
  };
  const closeProfile = () => {
    if (profileReturnChatId !== null) {
      setProfileId(null); setChatId(profileReturnChatId); setProfileReturnChatId(null);
    } else {
      setProfileId(null);
      exitToPrimary();
    }
  };
  const chatFromProfile = (id: number) => {
    // Keep chatRestoreRef: returning via 发消息 restores position too.
    setProfileReturnChatId(null); setProfileId(null); setArchiveId(null); setDeckOpen(false); setChatId(id);
  };
  const openArchive = (id: number) => {
    archiveReturnScrollRef.current = mainRef.current?.scrollTop ?? 0;
    setArchiveId(id);
    requestAnimationFrame(scrollAppToTop);
  };
  const closeArchive = () => {
    setArchiveId(null);
    requestAnimationFrame(() => {
      mainRef.current?.scrollTo(
        { top: archiveReturnScrollRef.current, behavior: "auto" });
    });
  };
  const openDeck = () => {
    enterSecondary();
    setChatId(null); setProfileId(null); setArchiveId(null); setDeckOpen(true);
  };
  const closeDeck = () => { setDeckOpen(false); exitToPrimary(); };
  const openCreate = () => { enterSecondary(); setCreateOpen(true); };
  const closeCreate = () => {
    setCreateOpen(false);
    // Created from the deck: back to the deck's top. Otherwise
    // back to the primary page where the user left it.
    if (deckOpen) requestAnimationFrame(scrollAppToTop);
    else exitToPrimary();
  };

  let content: ReactNode;
  if (home.isPending) {
    content = (
      <div className="pt-24 text-center">
        <BookHeart size={52} className="mx-auto text-[var(--accent)] floaty" />
        <p className="font-hand text-2xl mt-5">正在翻开你的手帐…</p>
      </div>
    );
  } else if (home.error || !data) {
    content = (
      <div className="paper-card relative mt-16 p-8 text-center">
        <Washi seed={0} className="-top-2.5 left-1/2 -translate-x-1/2" rotate={-2} />
        <p className="font-hand text-xl">手帐一时打不开</p>
        <p className="text-sm text-[var(--dim)] mt-2">可能是网络小状况，你的好友和聊天都还好好存着。</p>
        <button type="button" onClick={() => home.refetch()} className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2 mt-5">再试一次</button>
      </div>
    );
  } else if (!data.bootstrapped) {
    content = (
      <div className="pt-16 text-center px-4">
        <div className="relative inline-block">
          <BookHeart size={72} className="text-[var(--accent)] floaty" />
          <span className="sticker absolute -right-10 -top-2 bg-[var(--mustard)] text-[#4a3808] font-hand rotate-6">新朋友来啦</span>
        </div>
        <h1 className="font-hand text-3xl mt-6">第一次翻开这本手帐</h1>
        <p className="text-[var(--dim)] mt-3 leading-relaxed max-w-sm mx-auto">
          正在为你认识 5 位新朋友，他们住在不同的城市，<br />过着各自的生活。稍等片刻就好…
        </p>
        <div className="flex justify-center gap-2 mt-6" aria-label="正在生成">
          <i className="typing-dot w-2.5 h-2.5 rounded-full bg-[var(--accent)] inline-block" />
          <i className="typing-dot w-2.5 h-2.5 rounded-full bg-[var(--matcha)] inline-block" />
          <i className="typing-dot w-2.5 h-2.5 rounded-full bg-[var(--mustard)] inline-block" />
        </div>
        {bootstrapFailed && (
          <div className="mt-6">
            <p className="text-sm text-[var(--stamp)]">认识新朋友时出了点小状况</p>
            <button type="button" onClick={runBootstrap}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2 mt-3">再试一次</button>
          </div>
        )}
      </div>
    );
  } else if (chatFriend) {
    content = (
      <ChatPage friend={chatFriend} onClose={closeChat}
        onOpenProfile={(scrollTop, draft) => openProfileFromChat(chatFriend.id, scrollTop, draft)}
        restore={chatRestoreRef.current?.friendId === chatFriend.id ? chatRestoreRef.current : null}
        onRestored={() => { chatRestoreRef.current = null; }} toast={toast} />
    );
  } else if (archiveFriend) {
    content = <ArchivePage key={archiveFriend.id} friend={archiveFriend} onClose={closeArchive} toast={toast} />;
  } else if (profileFriend) {
    content = <ProfilePage home={{ ...data, moments: visibleMoments }} friend={profileFriend} onClose={closeProfile} onChat={chatFromProfile} onOpenArchive={openArchive} toast={toast} />;
  } else if (createOpen) {
    content = (
      <CreateFriendPage
        key={restoreJobId ?? "new"}
        onClose={closeCreate}
        toast={toast}
        restoreJobId={restoreJobId}
        onRestoreConsumed={() => setRestoreJobId(null)}
        onCreated={(id) => {
          setCreateOpen(false);
          setDeckOpen(false);
          openProfile(id);
        }} />
    );
  } else if (deckOpen) {
    content = <DeckPage home={data} onClose={closeDeck} toast={toast} onChat={openChat} onCreateFriend={openCreate} />;
  } else if (tab === "moments") {
    const momentGallery = feedGallery;
    content = (
      <div className="page-in">
        <PageTitle title="朋友圈" sub="朋友们今天的生活，都贴在这页手帐上" seed={0} />
        <ScrollFade axis="x" dragScroll className="-mx-1" innerClassName="flex gap-3 pt-2 pb-2 px-1" ariaLabel="好友快捷入口">
          <button type="button" onClick={openDeck}
            className="shrink-0 w-[72px] flex flex-col items-center gap-1.5">
            <span className="w-14 h-14 rounded-full border-2 border-dashed border-[var(--accent)] bg-[var(--surface)] flex items-center justify-center text-[var(--accent)] shadow-sm">
              <UserPlus size={24} />
            </span>
            <span className="text-xs font-hand">添加好友</span>
          </button>
          {data.friends.map((f) => (
            <button key={f.id} type="button" onClick={() => openProfile(f.id)}
              aria-label={`查看${f.name}的主页`}
              className="shrink-0 w-[72px] flex flex-col items-center gap-1.5">
              <span className="relative">
                <Avatar friend={f} size={56} />
                {f.unread > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold shadow">{f.unread}</span>
                )}
              </span>
              <span className="text-xs truncate w-full text-center">{f.name}</span>
            </button>
          ))}
        </ScrollFade>
        {/* Friend-application slips live only on the friends tab (and
            in the add-friend deck where they're filed) — not here, so
            the moments feed isn't carrying a duplicate notice. */}
        {data.unreadCommentReplies > 0 && (
          <button type="button"
            aria-label={`查看${data.unreadCommentReplies}条新评论回复`}
            onClick={() => {
              const target = data.moments.find((m) => m.unreadReplies > 0);
              if (!target) return;
              if (pendingNewMoments.length > 0) {
                revealNewMoments(pendingNewMoments.map((m) => m.id));
              }
              setFocusMoment({ id: target.id, nonce: Date.now() });
            }}
            className="btn-hand w-full mt-3 bg-[var(--accent)] text-[var(--on-accent)] py-2.5 font-hand text-base inline-flex items-center justify-center gap-2">
            <MessageCircle size={18} />
            有 {data.unreadCommentReplies} 条新回复，点这里去看看
          </button>
        )}
        {pendingNewMoments.length > 0 && (
          <button type="button"
            aria-label={`查看${pendingNewMoments.length}条新动态`}
            onClick={() => revealNewMoments(pendingNewMoments.map((m) => m.id), true)}
            className="btn-hand w-full mt-3 bg-[var(--matcha)] text-white py-2.5 font-hand text-base inline-flex items-center justify-center gap-2">
            <Sparkles size={18} />
            {pendingNewNames.join("、")} 刚发了{pendingNewMoments.length > 1 ? ` ${pendingNewMoments.length} 条` : ""}新动态，点这里看看
          </button>
        )}
        {visibleMoments.length === 0 ? (
          <div className="paper-card relative mt-6 p-8 text-center">
            <Washi seed={4} className="-top-2.5 left-1/2 -translate-x-1/2" rotate={2} />
            <Coffee size={36} className="mx-auto text-[var(--accent)]" />
            {data.friends.length === 0 ? (
              <>
                <p className="font-hand text-xl mt-3">这页手帐还空着</p>
                <p className="text-sm text-[var(--dim)] mt-2">点上面的「添加好友」，去认识几位新朋友吧。</p>
              </>
            ) : (
              <>
                <p className="font-hand text-xl mt-3">朋友们正在过自己的生活</p>
                <p className="text-sm text-[var(--dim)] mt-2">稍等一会儿，他们的动态就会贴到这页上。</p>
              </>
            )}
          </div>
        ) : (
          <MomentsMasonry
            moments={visibleMoments.filter((m) => friendById.has(m.characterId))}
            renderCard={(m) => (
              <MomentCard key={m.id} moment={m} friend={friendById.get(m.characterId)}
                onProfile={openProfile} nickname={data.settings.nickname} toast={toast}
                focusNonce={focusMoment?.id === m.id ? focusMoment.nonce : undefined}
                highlightNonce={highlightMoment?.id === m.id ? highlightMoment.nonce : undefined}
                onFocusConsumed={focusMoment?.id === m.id ? () => setFocusMoment(null) : undefined}
                onHighlightConsumed={highlightMoment?.id === m.id ? () => setHighlightMoment(null) : undefined}
                gallery={momentGallery} />
            )} />
        )}
      </div>
    );
  } else if (tab === "friends") {
    content = (
      <div className="page-in">
        <PageTitle title="我的好友" sub={`已经有 ${data.friends.length} 位朋友啦，数量不限，想加多少加多少`} seed={1} />
        <button type="button" onClick={openDeck}
          className="btn-hand w-full bg-[var(--accent)] text-[var(--on-accent)] py-3.5 text-lg inline-flex items-center justify-center gap-2 mt-2">
          <UserPlus size={20} />添加好友 · 翻翻新卡片
        </button>
        <div className="mt-5">
          <ApplicationsStrip applications={data.applications} onChat={openChat} />
        </div>
        <ul className="grid gap-4 mt-5 sm:grid-cols-2">
          {data.friends.map((f, i) => (
            <li key={f.id} className={`paper-card relative p-4 pt-5 ${i % 2 ? "rotate-[0.4deg]" : "-rotate-[0.4deg]"}`}>
              <Washi seed={f.id} className="-top-2.5 left-8" rotate={-4} />
              <div className="flex items-center gap-3">
                <button type="button" aria-label={`查看${f.name}的主页`} onClick={() => openProfile(f.id)}>
                  <Avatar friend={f} size={54} />
                </button>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => openProfile(f.id)} className="font-hand text-xl leading-tight text-left">
                    {f.name}<span className="text-sm text-[var(--dim)] ml-1.5 font-sans">{f.age}岁</span>
                  </button>
                  <div className="text-xs text-[var(--dim)] flex items-center gap-1 mt-0.5">
                    <MapPin size={11} className="text-[var(--stamp)]" />
                    {f.country === "中国" ? f.city : `${f.country} · ${f.city}`} · {f.occupation}
                  </div>
                  <div className="mt-1.5">
                    <RelationshipSticker friend={f} className="-rotate-1" />
                  </div>
                </div>
                <button type="button" aria-label={`和${f.name}聊天`} onClick={() => openChat(f.id)}
                  className="btn-hand bg-[var(--matcha)] text-white w-11 h-11 flex items-center justify-center shrink-0 relative">
                  <MessageCircle size={19} />
                  {f.unread > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold">{f.unread}</span>}
                </button>
              </div>
              <p className="text-sm leading-relaxed mt-3 line-clamp-2">{f.intro}</p>
              {f.lastMomentText && (
                <p className="text-xs text-[var(--dim)] mt-2.5 border-t border-dashed border-[var(--border)] pt-2.5 line-clamp-1">
                  最近动态：{f.lastMomentText}
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  } else if (tab === "messages") {
    const sorted = [...data.friends].sort((a, b) =>
      (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""));
    content = (
      <div className="page-in">
        <PageTitle title="消息" sub="和朋友们聊过的话，都记在这里" seed={3} />
        <ul className="space-y-3 mt-2">
          {sorted.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => openChat(f.id)} aria-label={`和${f.name}的对话`}
                className="paper-card relative w-full p-3.5 flex items-center gap-3 text-left">
                <span className="relative shrink-0">
                  <Avatar friend={f} size={52} />
                  {f.unread > 0 && <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold shadow">{f.unread}</span>}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-hand text-lg leading-tight flex items-center gap-2">
                      {f.name}
                      <RelationshipSticker friend={f} />
                    </span>
                    {f.lastMessageAt && <span className="text-[11px] text-[var(--dim)] shrink-0">{timeAgo(f.lastMessageAt)}</span>}
                  </span>
                  <span className={`block text-sm truncate mt-0.5 ${f.unread ? "font-medium" : "text-[var(--dim)]"}`}>
                    {f.lastMessage ?? "还没有聊过，去打个招呼吧"}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  } else {
    content = <SettingsPage home={data} toast={toast} />;
  }

  const tabs: Array<{ key: Tab; label: string; icon: ReactNode; badge?: number }> = [
    { key: "moments", label: "朋友圈", icon: <BookHeart size={22} />, badge: (data?.unreadCommentReplies ?? 0) + pendingNewMoments.length },
    { key: "friends", label: "好友", icon: <Users size={22} /> },
    { key: "messages", label: "消息", icon: <MessageCircle size={22} />, badge: unreadTotal },
    { key: "settings", label: "设置", icon: <SettingsIcon size={22} /> },
  ];
  const goTab = (t: Tab) => {
    const revealing = t === "moments" && pendingNewMoments.length > 0;
    setTab(t); setChatId(null); setProfileId(null); setArchiveId(null); setDeckOpen(false); setCreateOpen(false);
    // Any leftover locate state dies on navigation: entering a page
    // normally must never scroll to some earlier target.
    if (t !== "moments") { setFocusMoment(null); setHighlightMoment(null); }
    if (revealing) {
      // Tapping into 朋友圈 with new moments waiting reveals them
      // and lands on the newest one.
      revealNewMoments(pendingNewMoments.map((m) => m.id), true);
    } else {
      // Normal entry starts at the top (newest first), not wherever
      // the previous page happened to be scrolled to.
      primaryScrollRef.current = 0;
      requestAnimationFrame(scrollAppToTop);
    }
  };
  // Floating pills sit above the tab bar; when it auto-hides on
  // scroll they settle down toward the bottom edge with it.
  const floatBottomClass = inOverlay
    ? "bottom-safe-offset-24 md:bottom-20"
    : navHidden
      ? "bottom-safe-offset-6 md:bottom-20"
      : "bottom-36 md:bottom-20";

  return (
    <LightboxProvider toast={toast}>
    <div className="h-full overflow-hidden">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {!chatFriend && <PageScrollFades scrollRef={mainRef} />}
      <div className="mx-auto max-w-6xl h-full md:flex md:gap-6 md:px-6">
        <nav aria-label="主导航" className="hidden md:flex flex-col gap-2 w-44 shrink-0 pt-10 h-full overflow-y-auto overscroll-contain">
          <div className="font-hand text-2xl px-3 rotate-[-1deg]">慢慢来</div>
          <div className="text-xs text-[var(--dim)] px-3 mb-4">一本活着的手帐 ✿</div>
          {tabs.map((t) => (
            <button key={t.key} type="button" onClick={() => goTab(t.key)}
              aria-label={t.label} aria-current={!inOverlay && tab === t.key ? "page" : undefined}
              className={`btn-hand flex items-center gap-2.5 px-4 py-2.5 text-left relative ${
                !inOverlay && tab === t.key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)]"}`}>
              {t.icon}<span>{t.label}</span>
              {!!t.badge && <span className="ml-auto min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold">{t.badge}</span>}
            </button>
          ))}
          <button type="button" onClick={openDeck}
            className="btn-hand flex items-center gap-2.5 px-4 py-2.5 bg-[var(--mustard)] text-[#4a3808] mt-2">
            <UserPlus size={22} /><span>添加好友</span>
          </button>
        </nav>

        {/* The one scrolling region. Chat locks it (its message
            list scrolls instead, header/composer pinned); primary
            pages keep bottom padding to clear the tab bar, while
            secondary pages have no tab bar to clear. */}
        <main id="app-scroll" ref={mainRef}
          className={`flex-1 min-w-0 px-4 max-w-3xl mx-auto w-full h-full min-h-0 ${
            chatFriend
              ? "overflow-hidden"
              : `overflow-y-auto overscroll-contain ${inOverlay ? "pb-10 md:pb-12" : "pb-28 md:pb-12"}`}`}>
          {content}
        </main>
      </div>

      {/* Bottom tab bar: primary pages only. Secondary pages
          (chat, profile, archive, deck, create/edit) get the full
          height and their own back button. Every tab is the same
          fixed-size capsule (equal flex slots, fixed height) inside
          a uniform 6px inset, so the selected pink capsule is
          concentric with the bar's own rounded outline — leftmost
          and rightmost curves parallel the bar's ends. Scrolling
          down sinks + fades it away; scrolling up brings it back. */}
      {!inOverlay && (
      <nav aria-label="主导航" aria-hidden={navHidden || undefined}
        className={`md:hidden fixed bottom-0 inset-x-0 z-40 pb-safe transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none ${
          navHidden ? "translate-y-[calc(100%+16px)] opacity-0 pointer-events-none" : "translate-y-0 opacity-100"}`}>
        <div className="mx-3 mb-2 paper-card !rounded-full p-1.5 flex gap-1 shadow-lg">
          {tabs.map((t) => (
            <button key={t.key} type="button" onClick={() => goTab(t.key)}
              tabIndex={navHidden ? -1 : undefined}
              aria-label={t.label} aria-current={!inOverlay && tab === t.key ? "page" : undefined}
              className={`relative flex-1 basis-0 h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-full font-hand text-sm leading-none transition-colors duration-200 ${
                !inOverlay && tab === t.key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
              {t.icon}{t.label}
              {!!t.badge && <span className="absolute top-0.5 right-[calc(50%-30px)] min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold">{t.badge}</span>}
            </button>
          ))}
        </div>
      </nav>
      )}

      {pendingNewMoments.length > 0 && (inOverlay || tab !== "moments" || feedScrolled) && (
        <div className={`fixed left-1/2 -translate-x-1/2 z-40 max-w-[92vw] ${floatBottomClass} transition-[bottom] duration-300 ease-out motion-reduce:transition-none`}>
          <button type="button"
            aria-label={`查看${pendingNewMoments.length}条新动态`}
            onClick={() => goTab("moments")}
            className="btn-hand bg-[var(--matcha)] text-white px-5 py-2.5 font-hand text-[15px] shadow-xl inline-flex items-center gap-2 -rotate-1">
            <Sparkles size={16} className="shrink-0" />
            <span className="truncate">
              {pendingNewNames.join("、")} 刚发了{pendingNewMoments.length > 1 ? ` ${pendingNewMoments.length} 条` : ""}新动态
            </span>
            <ChevronDown size={16} className="shrink-0 rotate-180" />
          </button>
        </div>
      )}

      {!createOpen && activeCreationJob && (
        <div className={`fixed left-1/2 -translate-x-1/2 z-40 max-w-[92vw] ${floatBottomClass} transition-[bottom] duration-300 ease-out motion-reduce:transition-none`}>
          <div role="status"
            className="btn-hand bg-[var(--surface)] px-5 py-2.5 font-hand text-[15px] shadow-xl inline-flex items-center gap-2 -rotate-1">
            <span className="flex gap-1 shrink-0" aria-hidden>
              <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
              <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
              <i className="typing-dot w-1.5 h-1.5 rounded-full bg-[var(--accent)] inline-block" />
            </span>
            <span className="truncate">
              正在创造「{activeCreationJob.name}」· 已用时 {fmtElapsed(bannerNow - activeCreationJob.createdAt)}，通常 1-3 分钟，好了提醒你
            </span>
          </div>
        </div>
      )}

      {!createOpen && !activeCreationJob && failedCreationJob && (
        <div className={`fixed left-1/2 -translate-x-1/2 z-40 max-w-[94vw] ${floatBottomClass} transition-[bottom] duration-300 ease-out motion-reduce:transition-none`}>
          <div role="alert"
            className="paper-card px-4 py-2.5 shadow-xl flex items-center gap-2 -rotate-1">
            <span className="font-hand text-[15px] truncate">
              「{failedCreationJob.name}」创造没成功，档案保存着
            </span>
            <button type="button" aria-label={`重试创造${failedCreationJob.name}`}
              onClick={() => {
                void api.retryCreationJob({ jobId: failedCreationJob.id })
                  .then(() => queryClient.invalidateQueries({ queryKey: ["creation-jobs"] }))
                  .catch(() => toast("重试没开始，再点一次"));
              }}
              className="btn-hand shrink-0 bg-[var(--accent)] text-[var(--on-accent)] px-3 py-1 text-sm">
              重试
            </button>
            <button type="button" aria-label={`恢复${failedCreationJob.name}的档案继续修改`}
              onClick={() => {
                setRestoreJobId(failedCreationJob.id);
                setChatId(null); setProfileId(null); setArchiveId(null);
                setDeckOpen(false); openCreate();
              }}
              className="btn-hand shrink-0 bg-[var(--surface2)] px-3 py-1 text-sm">
              恢复档案
            </button>
            <button type="button" aria-label="忽略这条创造失败记录"
              onClick={() => {
                void api.dismissCreationJob({ jobId: failedCreationJob.id })
                  .then(() => queryClient.invalidateQueries({ queryKey: ["creation-jobs"] }))
                  .catch(() => undefined);
              }}
              className="shrink-0 text-[var(--dim)] p-1">
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {toastMsg && (
        <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-24 md:bottom-8 z-[90] w-max max-w-[92vw]">
          <div className="paper-card relative px-5 py-3 font-hand text-[15px] shadow-xl -rotate-1 flex items-center gap-2">
            <Sparkles size={16} className="text-[var(--mustard)] shrink-0" />
            <span>{toastMsg}</span>
            <button type="button" aria-label="关闭提示" onClick={() => setToastMsg("")} className="shrink-0 text-[var(--dim)]"><X size={15} /></button>
          </div>
        </div>
      )}
    </div>
    </LightboxProvider>
  );
}
