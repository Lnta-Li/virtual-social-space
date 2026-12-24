import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  foreignFriends: integer("foreign_friends").notNull().default(1),
  // Proactive-contact frequency: 0 关 / 1 克制 / 2 正常 / 3 热情.
  // (Was a boolean toggle; migration 0015 normalizes old 0/1 to 2.)
  proactive: integer("proactive").notNull().default(2),
  // Last time any friend proactively messaged: global pacing for
  // the while-open simulation, so friends don't all pile in.
  lastProactiveAt: integer("last_proactive_at", { mode: "timestamp_ms" }),
  // Owner cheat toggle: when on, each friend's profile page shows a
  // manual editor for affection value + relationship type. Off by
  // default on first open (immersion first; opt in via settings).
  manualAffection: integer("manual_affection").notNull().default(0),
  // Owner-only archive toggle: when on, each friend's profile page
  // shows a 查看档案 button opening the full character dossier
  // (settings doc, appearance anchor, sheet, photos, affection
  // history, voice, memory, complete chat log). On by default for
  // first-open; collaborators never see it.
  showArchive: integer("show_archive").notNull().default(1),
  // New-friend recommendations only show this gender: "" = no
  // limit, "男" / "女" = only that gender in the card pool.
  // Hand-created friends are not affected.
  recommendGender: text("recommend_gender").notNull().default(""),
  // New-friend batch size: how many cards one deck batch holds
  // (the add-friend stack refills toward this many ready cards).
  // Owner-adjustable 1-30, default 10. Cards already generated
  // beyond a lowered batch stay as reserve and slide into the
  // deck as cards are consumed, so nothing generated is wasted.
  friendBatchSize: integer("friend_batch_size").notNull().default(10),
  nickname: text("nickname").notNull().default("我"),
  // First-open friend generation state machine: 0 = not yet
  // generated, 2 = generation claimed/in flight (lastVisitAt is the
  // claim stamp), 1 = done. The bootstrap action atomically claims
  // 0 -> 2 so concurrent first opens generate exactly once; once 1
  // it never generates again, even if all friends are deleted.
  bootstrapped: integer("bootstrapped").notNull().default(0),
  lastVisitAt: integer("last_visit_at", { mode: "timestamp_ms" }),
});

export const characters = sqliteTable("characters", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  age: integer("age").notNull(),
  gender: text("gender").notNull(),
  city: text("city").notNull(),
  country: text("country").notNull().default("中国"),
  occupation: text("occupation").notNull(),
  intro: text("intro").notNull(),
  signature: text("signature").notNull().default(""),
  tagsJson: text("tags_json").notNull().default("[]"),
  avatarBlobKey: text("avatar_blob_key"),
  avatarUrl: text("avatar_url"),
  appearance: text("appearance").notNull().default(""),
  profileJson: text("profile_json").notNull().default("{}"),
  memorySummary: text("memory_summary").notNull().default(""),
  stateJson: text("state_json").notNull().default("{}"),
  // Affection （好感度） toward the user: starts at a first-impression
  // value in 0-10 when the friend is added, grows/shrinks with chat
  // and moments interaction, can pass 100. Null = not yet backfilled
  // (friends created before affection existed). The change history
  // lives in profileJson.affection_history; these columns are the
  // queryable current state, mirrored into profileJson.affection.
  affection: real("affection"),
  // stranger 0-10 / acquaintance 10-50 / friend 50-100 / bestie >100
  // derive from affection; lover is only ever confirmed in chat, ex
  // is a former lover after a breakup, master_servant （主仆） is set
  // manually / at creation / confirmed in chat. Lover, ex and
  // master_servant persist across affection values until changed.
  relationship: text("relationship", {
    enum: ["stranger", "acquaintance", "friend", "bestie", "lover", "ex", "master_servant"],
  }).notNull().default("stranger"),
  // Affection hit zero: they blocked the user. Messages are refused,
  // their moments are invisible, until a re-add request (with a
  // message that always reaches them) is accepted.
  blocked: integer("blocked").notNull().default(0),
  blockedAt: integer("blocked_at", { mode: "timestamp_ms" }),
  // Delayed reply scheduling: the friend is asleep/busy, so the
  // answer is due later (replyAwayReason: sleeping | busy). The
  // client checker materializes it when due. replyHandledUpTo is
  // the last user message id already answered (or deliberately not
  // answered), so dropped-reply races can be detected and healed.
  replyDueAt: integer("reply_due_at", { mode: "timestamp_ms" }),
  replyAwayReason: text("reply_away_reason"),
  replyHandledUpTo: integer("reply_handled_up_to").notNull().default(0),
  // A reply plan whose bubbles are still landing: its memory /
  // affection / relationship effects commit only once delivery
  // completes, so discarded bubbles never leak into memory.
  pendingPlanJson: text("pending_plan_json"),
  // Reply-generation lock: one generator per character at a time, so
  // messages the user fires off in a burst are coalesced into one
  // natural reply instead of racing duplicate generations. The token
  // is compare-and-swapped; a stale lock (crashed generation) expires.
  replyLockToken: text("reply_lock_token"),
  replyLockAt: integer("reply_lock_at", { mode: "timestamp_ms" }),
  // Live moments: when this friend is next due to post while the app
  // is open, sampled from their posting-style profile. The lock keeps
  // overlapping checks (two tabs) from generating duplicates.
  nextMomentAt: integer("next_moment_at", { mode: "timestamp_ms" }),
  momentLockToken: text("moment_lock_token"),
  momentLockAt: integer("moment_lock_at", { mode: "timestamp_ms" }),
  // Proactive messages: when this friend is next due to message the
  // user unprompted, sampled locally from relationship / affection /
  // personality / rhythm / frequency setting. The model is only
  // called for friends whose due time actually arrived.
  nextProactiveAt: integer("next_proactive_at", { mode: "timestamp_ms" }),
  // Four-panel character sheet （设定图）: front face / side profile /
  // front full body without head / back full body with hairstyle.
  // Internal identity reference only — never shown in the social UI,
  // exported for the owner. Lock = generation claim.
  sheetBlobKey: text("sheet_blob_key"),
  sheetUrl: text("sheet_url"),
  sheetLockToken: text("sheet_lock_token"),
  sheetLockAt: integer("sheet_lock_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const cards = sqliteTable("cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  age: integer("age").notNull(),
  gender: text("gender").notNull(),
  city: text("city").notNull(),
  country: text("country").notNull().default("中国"),
  occupation: text("occupation").notNull(),
  intro: text("intro").notNull(),
  tagsJson: text("tags_json").notNull().default("[]"),
  appearance: text("appearance").notNull().default(""),
  skeletonJson: text("skeleton_json").notNull().default("{}"),
  photoBlobKey: text("photo_blob_key"),
  photoUrl: text("photo_url"),
  // "preparing": replenishment card still being completed in the
  // background (profile text done, lifestyle photo pending). It only
  // joins "pool" once everything is ready, so it never shows half-done.
  status: text("status", { enum: ["preparing", "pool", "applied", "archived", "consumed"] }).notNull().default("pool"),
  purgeAt: integer("purge_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const applications = sqliteTable("applications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // cardId 0 = a re-add request to an existing (blocking) friend,
  // not a deck card. kind says which; message is the note the user
  // attached, which always reaches them; affectionReset is the low
  // starting value applied if a re-add is accepted.
  cardId: integer("card_id").notNull(),
  kind: text("kind", { enum: ["card", "readd"] }).notNull().default("card"),
  message: text("message").notNull().default(""),
  affectionReset: real("affection_reset"),
  // Claim stamp while an accepted application's profile is being
  // generated in the background during the pending wait.
  generatingAt: integer("generating_at", { mode: "timestamp_ms" }),
  name: text("name").notNull(),
  city: text("city").notNull(),
  photoUrl: text("photo_url"),
  status: text("status", { enum: ["pending", "accepted", "rejected", "failed"] }).notNull().default("pending"),
  decision: text("decision", { enum: ["accept", "reject"] }).notNull(),
  resolveAt: integer("resolve_at", { mode: "timestamp_ms" }).notNull(),
  characterId: integer("character_id"),
  error: text("error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
});

export const moments = sqliteTable("moments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  characterId: integer("character_id").notNull(),
  text: text("text").notNull(),
  location: text("location").notNull().default(""),
  photoBlobKey: text("photo_blob_key"),
  photoUrl: text("photo_url"),
  photoPrompt: text("photo_prompt"),
  // Owner-posted video moment （代角色发朋友圈： the owner syncs a real
  // photo/video the character posted on a real platform, as that
  // character). A video moment carries the clip + optional poster
  // here instead of photo fields; an owner-posted photo reuses the
  // photo fields above so gallery/export keep working.
  videoBlobKey: text("video_blob_key"),
  videoUrl: text("video_url"),
  videoPosterBlobKey: text("video_poster_blob_key"),
  videoPosterUrl: text("video_poster_url"),
  userLiked: integer("user_liked").notNull().default(0),
  likeCount: integer("like_count").notNull().default(0),
  // Where the moment came from: initial history, offline catch-up,
  // posted live while the app was open, or posted by the owner on
  // the character's behalf (owner sync of a real-platform post).
  // Live moments start unread (is_read=0) so the feed can hold them
  // behind a "有新动态" prompt instead of shoving the user's reading
  // position around; owner posts land read, straight into the feed.
  source: text("source", { enum: ["initial", "catchup", "live", "owner"] }).notNull().default("initial"),
  // Chinese translation when the moment itself is mainly in the
  // friend's native language (native-first tier); tap to view.
  translationZh: text("translation_zh"),
  isRead: integer("is_read").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const comments = sqliteTable("comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  momentId: integer("moment_id").notNull(),
  author: text("author", { enum: ["user", "character"] }).notNull(),
  characterId: integer("character_id"),
  text: text("text").notNull(),
  // Async comment replies: a user comment may carry a scheduled reply
  // (replyDueAt + replyStatus scheduled -> replying -> replied/skipped);
  // the character's reply row points back via replyToCommentId and
  // starts unread so the moments tab can badge it.
  replyToCommentId: integer("reply_to_comment_id"),
  // Chinese translation for a native-language comment reply.
  translationZh: text("translation_zh"),
  replyDueAt: integer("reply_due_at", { mode: "timestamp_ms" }),
  replyStatus: text("reply_status", { enum: ["none", "scheduled", "replying", "replied", "skipped"] }).notNull().default("none"),
  isRead: integer("is_read").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  characterId: integer("character_id").notNull(),
  role: text("role", { enum: ["user", "character"] }).notNull(),
  text: text("text").notNull(),
  // Media messages (photo/video/voice either direction). mediaDesc is
  // what the media shows (for voice: the transcript), kept so the
  // character remembers it in later context.
  mediaType: text("media_type", { enum: ["image", "video", "voice"] }),
  mediaDurationSec: real("media_duration_sec"),
  mediaUrl: text("media_url"),
  mediaBlobKey: text("media_blob_key"),
  mediaPosterUrl: text("media_poster_url"),
  mediaPosterBlobKey: text("media_poster_blob_key"),
  mediaDesc: text("media_desc").notNull().default(""),
  mediaStatus: text("media_status", { enum: ["ready", "pending", "failed"] }).notNull().default("ready"),
  // Single-use secret for the background video-generation callback;
  // never exposed to clients.
  mediaCallbackToken: text("media_callback_token"),
  // Scheduled delivery for character messages: a multi-bubble reply is
  // inserted with staggered deliver_at times (typing time per bubble)
  // and only becomes visible as each moment arrives, so bubbles land
  // one by one instead of all at once. Null = visible immediately.
  deliverAt: integer("deliver_at", { mode: "timestamp_ms" }),
  // Chinese translation when the bubble/caption/voice line is mainly
  // in the friend's native language; tap to view in chat.
  translationZh: text("translation_zh"),
  // Sent while blocked: stored so the user sees their own bubble with
  // the refused mark, but it never reaches the character.
  rejected: integer("rejected").notNull().default(0),
  isRead: integer("is_read").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Shared memories （共享记忆）: experiences this character really had
// outside the app — posts/browsing on real platforms, conversations
// with the owner through Muse — written in by the owner (manually in
// the archive, or by the owner's Muse through the owner-only
// addSharedMemory action) so the in-app character genuinely
// remembers them in chat. Kept apart from 重要记忆 (facts the
// character noted from in-app chat): shared memories are owner-
// authored, never generated, capped only by the recent-30 window
// injected into chat context. Starts empty; nothing is pre-seeded.
export const sharedMemories = sqliteTable("shared_memories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  characterId: integer("character_id").notNull(),
  content: text("content").notNull(),
  // Where the experience happened: X / 小红书 / 抖音 / Muse对话 /
  // 手动 / free text the owner writes.
  source: text("source").notNull().default("手动"),
  // When it happened (owner may backdate when syncing older
  // experiences); defaults to the write time.
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Archive export upload staging: the browser packs the zip (only it
// can read blob bytes — the server has no blob-read API), then sends
// it in base64 chunks. The finish action reassembles the bytes into
// space blobs and materializes the real .zip file into the owner's
// Muse workspace via the privileged writer, so Muse sends the
// owner the file body by path — base64 never passes through the
// chat context. The idx=-1 row is the package manifest (JSON result
// incl. filePath); chunk rows are retained until the 7-day expiry
// so the workspace file can be re-materialized, then swept with the
// blob and workspace file on the next export. Owner-only.
export const exportChunks = sqliteTable("export_chunks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: text("session_id").notNull(),
  fileName: text("file_name").notNull(),
  totalBytes: integer("total_bytes").notNull(),
  chunkCount: integer("chunk_count").notNull(),
  idx: integer("idx").notNull(),
  dataBase64: text("data_base64").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Durable create-a-friend jobs: clicking 创造角色 first persists the
// full draft payload here, then generation (a long inference call,
// typically 1-3 minutes) runs as a claimable job the client drives
// in the background. Leaving the page or closing the app loses
// nothing: the job resumes on next open, a stale "running" claim is
// reclaimed, failures retry and finally surface with the draft
// intact for restore. Owner-only.
export const creationJobs = sqliteTable("creation_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  status: text("status", { enum: ["pending", "running", "done", "failed"] })
    .notNull().default("pending"),
  // Human-readable progress line shown in the create dialog / banner.
  stage: text("stage").notNull().default(""),
  // The exact createCustomCharacter arguments (draft, affection,
  // relationship, images…) so the job can run or be restored later.
  payloadJson: text("payload_json").notNull(),
  displayName: text("display_name").notNull().default(""),
  characterId: integer("character_id"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Voice preview cache for the archive voice picker: one synthesized
// sample line per (character, voice, speed), generated in the
// background by an agent task running tts (same callback pattern as
// chat voice) and replayed from blobs afterwards.
export const voicePreviews = sqliteTable("voice_previews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cacheKey: text("cache_key").notNull(),
  characterId: integer("character_id").notNull(),
  voiceId: text("voice_id").notNull(),
  speed: integer("speed").notNull(),
  status: text("status", { enum: ["pending", "ready", "failed"] }).notNull().default("pending"),
  blobKey: text("blob_key"),
  url: text("url"),
  // Single-use secret for the background synthesis callback.
  token: text("token"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
