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
  status: text("status", { enum: ["pool", "applied", "archived", "consumed"] }).notNull().default("pool"),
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
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const comments = sqliteTable("comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  momentId: integer("moment_id").notNull(),
  author: text("author", { enum: ["user", "character"] }).notNull(),
  characterId: integer("character_id"),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  characterId: integer("character_id").notNull(),
  role: text("role", { enum: ["user", "character"] }).notNull(),
  text: text("text").notNull(),
  isRead: integer("is_read").notNull().default(1),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
