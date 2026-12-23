import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  foreignFriends: integer("foreign_friends").notNull().default(0),
  proactive: integer("proactive").notNull().default(0),
  nickname: text("nickname").notNull().default("我"),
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
  cardId: integer("card_id").notNull(),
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
  userLiked: integer("user_liked").notNull().default(0),
  likeCount: integer("like_count").notNull().default(0),
  // Where the moment came from: initial history, offline catch-up, or
  // posted live while the app was open. Live moments start unread
  // (is_read=0) so the feed can hold them behind a "有新动态" prompt
  // instead of shoving the user's reading position around.
  source: text("source", { enum: ["initial", "catchup", "live"] }).notNull().default("initial"),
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
  // Media messages (photo/video either direction). mediaDesc is what the
  // media shows, kept so the character remembers it in later context.
  mediaType: text("media_type", { enum: ["image", "video"] }),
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
  isRead: integer("is_read").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
