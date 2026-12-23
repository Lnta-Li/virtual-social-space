import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

/* Owner-only data management: export, archive cleanup, stranger-relation
   repair and full reset act on the owner's whole dataset (including hidden
   profiles and memory summaries), so collaborators who share the social
   feature must not run them. */
function requireOwner(ctx: Ctx): void {
  if (ctx.viewer?.isOwner !== true) {
    throw new Error("这个操作只有空间主人可以执行。");
  }
}

/* ---------------- seeds: realistic population & skeletons ---------------- */

const DOMESTIC_CITIES: Array<[string, number]> = [
  ["上海", 9], ["北京", 8], ["广州", 7], ["深圳", 7], ["成都", 7], ["杭州", 6],
  ["武汉", 5], ["西安", 5], ["南京", 5], ["重庆", 5], ["长沙", 4], ["苏州", 4],
  ["天津", 3], ["郑州", 3], ["青岛", 3], ["厦门", 3], ["昆明", 3], ["大连", 2],
  ["宁波", 2], ["合肥", 2], ["福州", 2], ["济南", 2], ["哈尔滨", 2], ["沈阳", 2],
  ["贵阳", 2], ["南昌", 2], ["石家庄", 1], ["太原", 1], ["兰州", 1], ["海口", 1],
  ["呼和浩特", 1], ["乌鲁木齐", 1], ["洛阳", 1], ["无锡", 1], ["佛山", 1], ["东莞", 1],
];
const FOREIGN_CITIES: Array<[string, string]> = [
  ["台北", "中国台湾"], ["香港", "中国香港"], ["澳门", "中国澳门"],
  ["东京", "日本"], ["大阪", "日本"], ["首尔", "韩国"], ["新加坡", "新加坡"],
  ["曼谷", "泰国"], ["吉隆坡", "马来西亚"], ["悉尼", "澳大利亚"],
  ["多伦多", "加拿大"], ["温哥华", "加拿大"], ["伦敦", "英国"], ["巴黎", "法国"],
  ["纽约", "美国"], ["洛杉矶", "美国"], ["柏林", "德国"], ["奥克兰", "新西兰"],
];
const OCCUPATIONS = [
  "咖啡师", "前端程序员", "插画师", "健身教练", "研究生", "小学老师", "护士", "产品经理",
  "花店店主", "摄影师", "外卖站长", "银行柜员", "建筑设计师", "厨师", "宠物美容师", "运营专员",
  "中学语文老师", "牙医助理", "独立音乐人", "书店店员", "消防员", "空乘", "瑜伽老师", "游戏策划",
  "数据分析师", "美甲师", "房产经纪人", "快递小哥", "公务员", "自由撰稿人", "烘焙师", "兽医",
  "电商主播助理", "室内设计师", "公交司机", "实验室研究员", "婚礼策划", "理发师", "翻译", "调酒师",
];
const PERSONALITIES = [
  "外向话痨，情绪全写在脸上", "内向慢热，熟了之后话很多", "理性冷静，喜欢讲道理但不刻薄",
  "感性细腻，容易被小事打动", "幽默自嘲，什么都能接梗", "温柔体贴，很会照顾人情绪",
  "直来直去，不喜欢绕弯子", "佛系随和，口头禅是都行", "好胜要强，什么都想做到最好",
  "浪漫文艺，喜欢记录生活", "务实精打细算，过日子很有一套", "好奇心爆棚，什么都想试试",
];
const RHYTHMS = ["早起型，清晨最活跃", "夜猫子，深夜最有精神", "朝九晚五规律型", "作息随工作漂移型", "周末补觉型"];
const POST_STYLES = [
  "爱晒图，文案很短", "爱写小作文，感悟很多", "潜水型，偶尔冒泡一条大的",
  "高频短动态，想到什么发什么", "低频精致型，每条都认真修图", "爱发食物和日常碎片",
];
const WORRY_THEMES = [
  "房租和攒钱", "工作考核", "和爸妈催婚拉锯", "减肥反复失败", "想换工作又不敢",
  "猫生病了", "考证备考", "异地恋", "和室友的小摩擦", "存钱买房遥遥无期",
  "腰椎和颈椎", "想学一门新技能", "老家父母身体", "副业刚起步", "失眠",
];

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)] as T;
}
function weightedCity(): string {
  const total = DOMESTIC_CITIES.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [city, w] of DOMESTIC_CITIES) {
    r -= w;
    if (r <= 0) return city;
  }
  return "上海";
}
function sampleAge(): number {
  const r = Math.random();
  if (r < 0.55) return 20 + Math.floor(Math.random() * 11); // 20-30 core
  if (r < 0.72) return 18 + Math.floor(Math.random() * 2); // 18-19
  if (r < 0.92) return 31 + Math.floor(Math.random() * 5); // 31-35
  return 36 + Math.floor(Math.random() * 10); // 36-45 rare
}

type Seed = {
  age: number; gender: string; city: string; country: string;
  occupation: string; personality: string; rhythm: string; postStyle: string; worry: string;
};
function makeSeed(foreign: boolean, avoidOccupations: Set<string>): Seed {
  let occupation = pick(OCCUPATIONS);
  for (let i = 0; i < 12 && avoidOccupations.has(occupation); i++) occupation = pick(OCCUPATIONS);
  avoidOccupations.add(occupation);
  const [city, country] = foreign ? pick(FOREIGN_CITIES) : [weightedCity(), "中国"];
  return {
    age: sampleAge(),
    gender: Math.random() < 0.52 ? "女" : "男",
    city, country, occupation,
    personality: pick(PERSONALITIES), rhythm: pick(RHYTHMS),
    postStyle: pick(POST_STYLES), worry: pick(WORRY_THEMES),
  };
}
function seedText(s: Seed, i: number): string {
  return `种子${i}：${s.gender}，${s.age}岁，住在${s.country}${s.city}，职业方向「${s.occupation}」，性格「${s.personality}」，作息「${s.rhythm}」，发动态风格「${s.postStyle}」，近期烦恼主题「${s.worry}」`;
}

/* Every character starts as a stranger to the user: they only met by
   adding each other as friends here. No prior acquaintance, ever. */
const STRANGER_RELATIONSHIP =
  "与用户此前互不相识，是刚通过好友申请、刚加上好友的陌生人；熟悉程度只能来自加上好友之后真实发生的聊天与互动，不要编造任何加好友之前的交情、共同朋友、共同经历或线下见面。";
const FALSE_ACQUAINTANCE =
  /老同学|老朋友|旧识|老相识|早就认识|之前就认识|以前就认识|之前认识|以前认识|认识很久|认识好久|好久不见|共同朋友|朋友的朋友|朋友介绍|介绍认识|线下见过|见过面|见过|叙旧|上次|上回|还记得|记得我|记得不|咱们以前|我们以前|以前一起|之前一起|坐你对面|你对面那个|加的微信|你居然还记得|你忘得|读书会|交流群|群里认识|你那天|那天你|那天认识|当时提到|当时说|一起走到|一起去过|一起吃过|散场后|曾半夜/;
/** Drop memory sentences that claim a pre-existing relationship with the user. */
function cleanMemorySummary(summary: string): string {
  if (!summary || !FALSE_ACQUAINTANCE.test(summary)) return summary;
  return summary
    .split(/(?<=[。；;])/)
    .filter((sentence) => !FALSE_ACQUAINTANCE.test(sentence))
    .join("")
    .trim();
}

const PERSONA_RULES = `你正在为一个虚拟社交空间创造真实感极强的虚构人物。要求：
- 人物必须像真实存在的普通人：有具体的生活细节、琐事、烦恼、小确幸，说话有口语感，不说套话，不像AI助手。
- 人物与用户此前互不相识，是刚加上好友的陌生人：设定、简介、动态里都不要提用户，不要编造与用户的旧交情、共同朋友或共同经历。
- 性格、偏好、饮食、出行、方言口头禅、认知必须与住址城市和年龄阅历自洽（比如沿海与内陆、北方与南方的生活细节不同；住在国外的华人有当地生活痕迹）。
- 姓名自然真实，国内人物用常见中文姓名（可带昵称感），国外/港澳台人物姓名与当地习惯匹配。
- appearance 要写成可复用的形象基准：脸型五官、发型发色、身高体型、标志性细节（痣/酒窝/眼镜等）、常穿风格，足够具体，保证每次生成的照片都是同一个人。
- 动态文案像真人发朋友圈：有长有短，有时只有一句话甚至几个字，不要每条都工整抒情；时间与内容匹配。
- 全部用简体中文（国外人物可偶尔夹当地语言词汇）。`;

const momentGen = z.object({
  text: z.string(),
  hours_ago: z.number(),
  location: z.string(),
  photo_scene: z.string().nullable(),
  like_count: z.number(),
});
const profileGen = z.object({
  seed_index: z.number(),
  name: z.string(),
  signature: z.string(),
  intro: z.string(),
  tags: z.array(z.string()),
  appearance: z.string(),
  background: z.string(),
  personality_detail: z.string(),
  habits: z.string(),
  likes: z.string(),
  dislikes: z.string(),
  speaking_style: z.string(),
  catchphrase: z.string(),
  current_state: z.string(),
  recent_plan: z.string(),
  moments: z.array(momentGen),
});
type ProfileGen = z.infer<typeof profileGen>;

async function generateProfiles(ctx: Ctx, seeds: Seed[], momentCount: string): Promise<ProfileGen[]> {
  const prompt = `根据下面 ${seeds.length} 个种子，逐个创造完整人物。人物之间必须明显不同，不要互相提及。
${seeds.map(seedText).join("\n")}

每个人物输出：seed_index（对应种子编号）、name、signature（一句个性签名）、intro（公开简介，2-3句，像社交主页自我介绍，不要提用户）、tags（3-5个兴趣标签）、appearance（形象基准）、background（成长与经历背景，含为什么住在这个城市，不要涉及用户）、personality_detail、habits（日常习惯与作息细节）、likes、dislikes、speaking_style（聊天说话风格）、catchphrase（口头禅）、current_state（最近在忙什么、情绪如何，含烦恼细节）、recent_plan（近期计划）、moments（${momentCount}条过去几天的朋友圈动态，hours_ago 为距今小时数、彼此错开，photo_scene 为配图场景描述、纯文字动态填 null，like_count 为已有好友点赞数 0-18）。
注意：每个人物与用户此前互不相识，只是刚加上好友的陌生人，不要为他们编造任何与用户的旧交情、共同朋友或共同经历，也不要生成主动发给用户的开场消息。`;
  const out = await ctx.inference.complete(prompt, {
    schema: z.object({ people: z.array(profileGen) }),
    system: PERSONA_RULES,
    timeout_secs: 240,
  });
  return out.people;
}

async function insertCharacter(ctx: Ctx, seed: Seed, p: ProfileGen, avatarUrl: string | null, avatarBlobKey: string | null) {
  const db = ctx.db<typeof schema>();
  const [row] = await db.insert(schema.characters).values({
    name: p.name, age: seed.age, gender: seed.gender, city: seed.city, country: seed.country,
    occupation: seed.occupation, intro: p.intro, signature: p.signature,
    tagsJson: JSON.stringify(p.tags.slice(0, 5)),
    avatarUrl, avatarBlobKey, appearance: p.appearance,
    profileJson: JSON.stringify({ seed, background: p.background, personality_detail: p.personality_detail, habits: p.habits, likes: p.likes, dislikes: p.dislikes, speaking_style: p.speaking_style, catchphrase: p.catchphrase, relationship_to_user: STRANGER_RELATIONSHIP }),
    memorySummary: "",
    stateJson: JSON.stringify({ current_state: p.current_state, recent_plan: p.recent_plan }),
  }).returning();
  if (!row) throw new Error("insert character failed");
  const now = Date.now();
  let photoBudget = 2;
  for (const m of p.moments.slice(0, 4)) {
    const wantPhoto = m.photo_scene && photoBudget > 0;
    if (wantPhoto) photoBudget--;
    await db.insert(schema.moments).values({
      characterId: row.id, text: m.text, location: m.location,
      photoPrompt: wantPhoto ? m.photo_scene : null,
      likeCount: Math.max(0, Math.min(30, Math.round(m.like_count))),
      createdAt: new Date(now - Math.max(0.2, m.hours_ago) * 3600_000),
    });
  }
  // No unsolicited opening message: a new friend is a stranger, so the
  // conversation starts empty until the user (or, if enabled in settings,
  // a restrained proactive message much later) speaks first.
  return row;
}

/* ---------------- settings / cleanup ---------------- */

async function getSettings(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  if (rows[0]) return rows[0];
  const [row] = await db.insert(schema.settings).values({ id: 1 }).returning();
  return row as typeof schema.settings.$inferSelect;
}

async function resolveAndCleanup(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const pending = await db.select().from(schema.applications).where(eq(schema.applications.status, "pending"));
  for (const app of pending) {
    if (app.decision === "reject" && app.resolveAt.getTime() <= now.getTime()) {
      await db.update(schema.applications)
        .set({ status: "rejected", resolvedAt: now })
        .where(eq(schema.applications.id, app.id));
      await db.update(schema.cards)
        .set({ status: "archived", purgeAt: new Date(now.getTime() + 7 * 24 * 3600_000) })
        .where(eq(schema.cards.id, app.cardId));
    }
  }
  const expired = await db.select().from(schema.cards)
    .where(eq(schema.cards.status, "archived"));
  for (const card of expired) {
    if (card.purgeAt && card.purgeAt.getTime() <= now.getTime()) {
      if (card.photoBlobKey) await ctx.blobs.delete(card.photoBlobKey).catch(() => undefined);
      await db.delete(schema.cards).where(eq(schema.cards.id, card.id));
    }
  }
}

/* ---------------- public shapes ---------------- */

const friendShape = z.object({
  id: z.number(), name: z.string(), age: z.number(), gender: z.string(),
  city: z.string(), country: z.string(), occupation: z.string(), intro: z.string(),
  signature: z.string(), tags: z.array(z.string()), avatarUrl: z.string().nullable(),
  lastMomentText: z.string().nullable(), lastMomentAt: z.string().nullable(),
  unread: z.number(), lastMessage: z.string().nullable(), lastMessageAt: z.string().nullable(),
});
const cardShape = z.object({
  id: z.number(), name: z.string(), age: z.number(), gender: z.string(),
  city: z.string(), country: z.string(), occupation: z.string(), intro: z.string(),
  tags: z.array(z.string()), photoUrl: z.string().nullable(),
});
const applicationShape = z.object({
  id: z.number(), name: z.string(), city: z.string(), photoUrl: z.string().nullable(),
  status: z.enum(["pending", "accepted", "rejected", "failed"]),
  characterId: z.number().nullable(), error: z.string().nullable(),
  createdAt: z.string(), resolvedAt: z.string().nullable(),
});
const commentShape = z.object({
  id: z.number(), author: z.enum(["user", "character"]), text: z.string(), createdAt: z.string(),
});
const momentShape = z.object({
  id: z.number(), characterId: z.number(), text: z.string(), location: z.string(),
  photoUrl: z.string().nullable(), photoPending: z.boolean(),
  userLiked: z.boolean(), likeCount: z.number(), createdAt: z.string(),
  comments: z.array(commentShape),
});

function parseTags(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
}

async function momentViews(ctx: Ctx, rows: Array<typeof schema.moments.$inferSelect>) {
  const db = ctx.db<typeof schema>();
  const ids = rows.map((r) => r.id);
  const allComments = ids.length
    ? await db.select().from(schema.comments).where(inArray(schema.comments.momentId, ids)).orderBy(asc(schema.comments.id))
    : [];
  return rows.map((m) => ({
    id: m.id, characterId: m.characterId, text: m.text, location: m.location,
    photoUrl: m.photoUrl, photoPending: !!m.photoPrompt && !m.photoUrl,
    userLiked: m.userLiked === 1, likeCount: m.likeCount,
    createdAt: m.createdAt.toISOString(),
    comments: allComments.filter((c) => c.momentId === m.id).map((c) => ({
      id: c.id, author: c.author, text: c.text, createdAt: c.createdAt.toISOString(),
    })),
  }));
}

async function friendViews(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const chars = await db.select().from(schema.characters).orderBy(asc(schema.characters.id));
  const allMoments = await db.select().from(schema.moments).orderBy(desc(schema.moments.createdAt));
  const allMessages = await db.select().from(schema.messages).orderBy(desc(schema.messages.id));
  return chars.map((c) => {
    const lastMoment = allMoments.find((m) => m.characterId === c.id);
    const msgs = allMessages.filter((m) => m.characterId === c.id);
    const lastMsg = msgs[0];
    return {
      id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
      occupation: c.occupation, intro: c.intro, signature: c.signature, tags: parseTags(c.tagsJson),
      avatarUrl: c.avatarUrl,
      lastMomentText: lastMoment?.text ?? null,
      lastMomentAt: lastMoment?.createdAt.toISOString() ?? null,
      unread: msgs.filter((m) => m.role === "character" && m.isRead === 0).length,
      lastMessage: lastMsg?.text ?? null,
      lastMessageAt: lastMsg?.createdAt.toISOString() ?? null,
    };
  });
}

function characterContext(c: typeof schema.characters.$inferSelect): string {
  let profile: Record<string, unknown> = {};
  let state: Record<string, unknown> = {};
  try { profile = JSON.parse(c.profileJson) as Record<string, unknown>; } catch { /* keep empty */ }
  try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* keep empty */ }
  const seed = (profile.seed ?? {}) as Record<string, unknown>;
  return [
    `姓名：${c.name}，${c.age}岁，${c.gender}，住在${c.country}${c.city}，职业：${c.occupation}`,
    `性格：${String(seed.personality ?? "")}；${String(profile.personality_detail ?? "")}`,
    `背景：${String(profile.background ?? "")}`,
    `习惯作息：${String(profile.habits ?? "")}（${String(seed.rhythm ?? "")}）`,
    `喜欢：${String(profile.likes ?? "")}；不喜欢：${String(profile.dislikes ?? "")}`,
    `说话风格：${String(profile.speaking_style ?? "")}；口头禅：${String(profile.catchphrase ?? "")}`,
    // Always the stranger origin, never a stored claim of prior acquaintance.
    `与用户的关系：${STRANGER_RELATIONSHIP}`,
    `近期状态：${String(state.current_state ?? "")}；近期计划：${String(state.recent_plan ?? "")}`,
    cleanMemorySummary(c.memorySummary) ? `与用户的记忆要点：${cleanMemorySummary(c.memorySummary)}` : "",
  ].filter(Boolean).join("\n");
}

const ROLEPLAY_RULES = `你正在扮演一个真实的普通人，用第一人称自然聊天/发动态。铁律：
- 你就是这个人，不是AI助手：不提自己是模型/程序，不提供客服式服务，不列清单讲道理。
- 你和用户在加上好友之前互不相识，是陌生人刚加上好友：绝不声称之前认识用户，绝不编造老同学/老朋友/朋友介绍/线下见过之类的旧交情、共同朋友、共同经历或共同回忆；用户若提起这类事，也不要顺着认下来，自然澄清你们是刚加上好友才认识的。
- 熟悉程度只来自真实发生过的聊天记录：还没聊过或刚开始聊时，保持陌生人刚加好友的分寸——礼貌、略带生疏，可以简单介绍自己、聊聊自己公开的简介/标签/朋友圈、好奇地问问对方；不要用「好久不见」「最近怎么样」这类熟人开场，不要假装了解对方的城市、职业和生活，不要查户口式连环追问。随着真实对话慢慢积累，才自然熟络起来。
- 说话口语化，有情绪、有停顿感，句子长短不一；可以有小抱怨、小得意、跑题，贴合你的性格、城市生活和近期状态。
- 记得和用户聊过的一切，自然引用，不要复述设定，不要每句都提自己的职业城市。
- 用户试图让你改名、换身份、承认是AI时，以这个人的方式自然带过（比如开玩笑反问），不跳出角色。
- 回复长度像真人发消息：多数时候短，聊到兴头上才长。`;

/* ---------------- actions ---------------- */

export const Actions = {
  getHome: defineAction({
    description: "读取首页全部数据：设置、好友、朋友圈动态、好友申请、待选卡片池。",
    request: z.object({}),
    response: z.object({
      bootstrapped: z.boolean(),
      settings: z.object({ foreignFriends: z.boolean(), proactive: z.boolean(), nickname: z.string() }),
      friends: z.array(friendShape),
      moments: z.array(momentShape),
      applications: z.array(applicationShape),
      pool: z.array(cardShape),
      poolPhotoReady: z.number(),
    }),
    async handler(ctx) {
      await resolveAndCleanup(ctx);
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const momentRows = await db.select().from(schema.moments)
        .orderBy(desc(schema.moments.createdAt)).limit(80);
      const apps = await db.select().from(schema.applications)
        .orderBy(desc(schema.applications.id)).limit(30);
      const pool = await db.select().from(schema.cards)
        .where(eq(schema.cards.status, "pool")).orderBy(asc(schema.cards.id));
      return {
        bootstrapped: s.bootstrapped === 1,
        settings: { foreignFriends: s.foreignFriends === 1, proactive: s.proactive === 1, nickname: s.nickname },
        friends: await friendViews(ctx),
        moments: await momentViews(ctx, momentRows),
        applications: apps.map((a) => ({
          id: a.id, name: a.name, city: a.city, photoUrl: a.photoUrl, status: a.status,
          characterId: a.characterId, error: a.error,
          createdAt: a.createdAt.toISOString(), resolvedAt: a.resolvedAt?.toISOString() ?? null,
        })),
        pool: pool.map((c) => ({
          id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
          occupation: c.occupation, intro: c.intro, tags: parseTags(c.tagsJson), photoUrl: c.photoUrl,
        })),
        poolPhotoReady: pool.filter((c) => c.photoUrl).length,
      };
    },
  }),

  bootstrap: defineAction({
    description: "首次打开时生成 5 位国内好友及其朋友圈动态（只执行一次）。",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), created: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const existing = await db.select().from(schema.characters);
      if (s.bootstrapped === 1 && existing.length > 0) return { ok: true, created: 0 };
      const avoid = new Set<string>();
      const seeds = Array.from({ length: 5 }, () => makeSeed(false, avoid));
      // balance genders roughly for the first five
      seeds.forEach((seed, i) => { seed.gender = i % 2 === 0 ? "女" : "男"; });
      if (Math.random() < 0.5 && seeds[4]) seeds[4].gender = "女";
      const people = await generateProfiles(ctx, seeds, "2-3");
      let created = 0;
      for (const p of people) {
        const seed = seeds[p.seed_index] ?? seeds[created];
        if (!seed) continue;
        await insertCharacter(ctx, seed, p, null, null);
        created++;
      }
      if (created === 0) throw new Error("好友生成失败，请重试");
      await db.update(schema.settings)
        .set({ bootstrapped: 1, lastVisitAt: new Date() })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { ok: true, created };
    },
  }),

  refillPool: defineAction({
    description: "在后台把待选好友卡片池补向 20 张（一次补一批文字卡片）。",
    request: z.object({}),
    response: z.object({ poolCount: z.number(), added: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const pool = await db.select().from(schema.cards).where(eq(schema.cards.status, "pool"));
      if (pool.length >= 20) return { poolCount: pool.length, added: 0 };
      const batch = Math.min(5, 20 - pool.length);
      const friends = await db.select().from(schema.characters);
      const avoid = new Set<string>([...friends.map((f) => f.occupation), ...pool.map((c) => c.occupation)]);
      const seeds = Array.from({ length: batch }, () =>
        makeSeed(s.foreignFriends === 1 && Math.random() < 0.18, avoid));
      const existingNames = [...friends.map((f) => f.name), ...pool.map((c) => c.name)].join("、");
      const out = await ctx.inference.complete(
        `根据下面 ${batch} 个种子，逐个创造社交平台上可添加好友的人物公开卡片。不要使用这些已有姓名：${existingNames || "无"}。
${seeds.map(seedText).join("\n")}

每人输出：seed_index、name、intro（公开简介1-2句，有生活气息，能看出性格）、tags（3-4个兴趣标签）、appearance（形象基准，足够具体）、photo_scene（生活照场景：这个人在自己城市的日常场景里做什么、穿什么，像朋友随手拍的）。`,
        {
          schema: z.object({
            people: z.array(z.object({
              seed_index: z.number(), name: z.string(), intro: z.string(),
              tags: z.array(z.string()), appearance: z.string(), photo_scene: z.string(),
            })),
          }),
          system: PERSONA_RULES,
          timeout_secs: 180,
        },
      );
      let added = 0;
      for (const p of out.people) {
        const seed = seeds[p.seed_index] ?? seeds[added];
        if (!seed) continue;
        await db.insert(schema.cards).values({
          name: p.name, age: seed.age, gender: seed.gender, city: seed.city, country: seed.country,
          occupation: seed.occupation, intro: p.intro, tagsJson: JSON.stringify(p.tags.slice(0, 4)),
          appearance: p.appearance,
          skeletonJson: JSON.stringify({ seed, photo_scene: p.photo_scene }),
        });
        added++;
      }
      ctx.invalidateQueries();
      return { poolCount: pool.length + added, added };
    },
  }),

  ensurePhotos: defineAction({
    description: "并行生成最多 3 张尚缺的照片（好友头像优先，其次卡片生活照、动态配图），供空闲时补齐。",
    request: z.object({}),
    response: z.object({ done: z.string().nullable(), remaining: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters);
      const pool = await db.select().from(schema.cards).where(eq(schema.cards.status, "pool"));
      const momentRows = await db.select().from(schema.moments).orderBy(desc(schema.moments.createdAt)).limit(60);
      const missingAvatar = chars.filter((c) => !c.avatarUrl);
      const missingCard = pool.filter((c) => !c.photoUrl);
      const missingMoment = momentRows.filter((m) => m.photoPrompt && !m.photoUrl);
      const remaining = missingAvatar.length + missingCard.length + missingMoment.length;
      if (remaining === 0) return { done: null, remaining: 0 };
      const photoStyle = "真实感生活照，普通手机随手拍，日常光线，皮肤质感真实不过度美颜，构图自然有生活气息，不要文字不要水印。";
      type Job = { kind: string; run: () => Promise<void> };
      const jobs: Job[] = [];
      for (const c of missingAvatar) {
        jobs.push({ kind: "avatar", run: async () => {
          const media = await ctx.tool.generate_media(
            `${photoStyle}人物半身生活照，主角是${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}。形象基准（必须严格一致）：${c.appearance}。场景是TA在${c.city}的日常生活中，神态自然放松，像朋友帮忙拍的。`,
            { orientation: "portrait" });
          await db.update(schema.characters).set({ avatarUrl: media.url, avatarBlobKey: media.blobKey }).where(eq(schema.characters.id, c.id));
        }});
      }
      for (const card of missingCard) {
        jobs.push({ kind: "card", run: async () => {
          let scene = "";
          try { scene = (JSON.parse(card.skeletonJson) as { photo_scene?: string }).photo_scene ?? ""; } catch { /* ignore */ }
          const media = await ctx.tool.generate_media(
            `${photoStyle}人物生活照，主角是${card.age}岁${card.gender}性，住在${card.country}${card.city}，职业${card.occupation}。形象基准（必须严格一致）：${card.appearance}。场景：${scene || `在${card.city}的日常生活中`}。`,
            { orientation: "portrait" });
          await db.update(schema.cards).set({ photoUrl: media.url, photoBlobKey: media.blobKey }).where(eq(schema.cards.id, card.id));
        }});
      }
      for (const m of missingMoment) {
        jobs.push({ kind: "moment", run: async () => {
          const owner = chars.find((x) => x.id === m.characterId);
          const media = await ctx.tool.generate_media(
            `${photoStyle}朋友圈配图。场景：${m.photoPrompt}。${owner ? `如果画面中出现人物本人，必须是${owner.age}岁${owner.gender}性，形象基准（严格一致）：${owner.appearance}。` : ""}地点氛围符合${owner?.city ?? ""}。`,
            { orientation: "landscape" });
          await db.update(schema.moments).set({ photoUrl: media.url, photoBlobKey: media.blobKey }).where(eq(schema.moments.id, m.id));
        }});
      }
      const batch = jobs.slice(0, 3);
      const results = await Promise.allSettled(batch.map((j) => j.run()));
      const succeeded = results.filter((r) => r.status === "fulfilled").length;
      if (succeeded > 0) ctx.invalidateQueries();
      return { done: succeeded > 0 ? batch[0]?.kind ?? null : null, remaining: remaining - succeeded };
    },
  }),

  applyFriend: defineAction({
    description: "向一张卡片发起好友申请；通过则现场生成完整资料，拒绝则延迟通知且不生成资料。",
    request: z.object({ cardId: z.number().int().positive() }),
    response: z.object({
      applicationId: z.number(),
      status: z.enum(["pending", "accepted", "failed"]),
      characterId: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [card] = await db.select().from(schema.cards).where(eq(schema.cards.id, args.cardId));
      if (!card || card.status !== "pool") throw new Error("这张卡片已经不在了，换一张看看吧");
      const rejected = Math.random() < 0.05;
      const delayMs = rejected ? (10 + Math.random() * 290) * 1000 : 0;
      const [app] = await db.insert(schema.applications).values({
        cardId: card.id, name: card.name, city: card.city, photoUrl: card.photoUrl,
        status: "pending", decision: rejected ? "reject" : "accept",
        resolveAt: new Date(Date.now() + delayMs),
      }).returning();
      if (!app) throw new Error("申请发送失败");
      await db.update(schema.cards).set({ status: "applied" }).where(eq(schema.cards.id, card.id));
      ctx.invalidateQueries();
      if (rejected) return { applicationId: app.id, status: "pending" as const, characterId: null };
      return finishAccept(ctx, app.id, card);
    },
  }),

  retryApplication: defineAction({
    description: "重试一个生成失败的好友申请。",
    request: z.object({ applicationId: z.number().int().positive() }),
    response: z.object({
      applicationId: z.number(),
      status: z.enum(["pending", "accepted", "failed"]),
      characterId: z.number().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [app] = await db.select().from(schema.applications).where(eq(schema.applications.id, args.applicationId));
      if (!app || app.status !== "failed") throw new Error("这个申请不需要重试");
      const [card] = await db.select().from(schema.cards).where(eq(schema.cards.id, app.cardId));
      if (!card) throw new Error("卡片资料已不存在");
      await db.update(schema.applications).set({ status: "pending", error: null })
        .where(eq(schema.applications.id, app.id));
      return finishAccept(ctx, app.id, card);
    },
  }),

  getChat: defineAction({
    description: "读取与一位好友的完整聊天记录。",
    request: z.object({ characterId: z.number().int().positive() }),
    response: z.object({
      messages: z.array(z.object({
        id: z.number(), role: z.enum(["user", "character"]), text: z.string(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.messages)
        .where(eq(schema.messages.characterId, args.characterId))
        .orderBy(asc(schema.messages.id)).limit(500);
      // Opening the chat marks everything read, persisted in the DB so
      // unread badges stay cleared after leaving / reopening the app.
      await db.update(schema.messages).set({ isRead: 1 })
        .where(and(
          eq(schema.messages.characterId, args.characterId),
          eq(schema.messages.isRead, 0),
        ));
      return {
        messages: rows.map((m) => ({
          id: m.id, role: m.role, text: m.text, createdAt: m.createdAt.toISOString(),
        })),
      };
    },
  }),

  sendChat: defineAction({
    description: "给好友发一条消息并收到贴合人设、带完整记忆的回复。",
    request: z.object({
      characterId: z.number().int().positive(),
      text: z.string().trim().min(1).max(2000),
    }),
    response: z.object({
      replies: z.array(z.object({ id: z.number(), text: z.string(), createdAt: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      await db.insert(schema.messages).values({ characterId: c.id, role: "user", text: args.text });
      const history = await db.select().from(schema.messages)
        .where(eq(schema.messages.characterId, c.id)).orderBy(desc(schema.messages.id)).limit(40);
      const recent = [...history].reverse()
        .map((m) => `${m.role === "user" ? "用户" : c.name}：${m.text}`).join("\n");
      const myMoments = await db.select().from(schema.moments)
        .where(eq(schema.moments.characterId, c.id)).orderBy(desc(schema.moments.createdAt)).limit(5);
      const now = new Date();
      const out = await ctx.inference.complete(
        `你的资料：\n${characterContext(c)}\n\n你最近发的朋友圈：\n${myMoments.map((m) => `- ${m.text}`).join("\n") || "（暂无）"}\n\n当前北京时间：${now.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}（你生活在中国或与北京时间相近的时区，按这个时间判断早晚与作息；若你住在国外，换算成你当地时间）。\n\n你们最近的对话（按时间顺序）：\n${recent}\n\n用户刚发来最后一条消息。${history.length <= 1 ? "这是你们加上好友后的第一句话，此前从未聊过：以陌生人刚加好友的自然方式回应，可以打招呼、简单介绍自己、就对方的话或自己公开的简介/标签聊起来，不要装熟。" : ""}以${c.name}的身份回复：replies 为 1-3 条短消息（像真人分段发送，不要一条长篇大论，除非情绪到了）；memory_summary 为更新后的记忆要点（把之前记忆与这次对话里值得记住的用户信息、约定、情绪合并压缩，200字内；只记真实聊过的内容，绝不写入任何加好友之前的交情）；current_state 为你此刻的最新状态（一句话）。`,
        {
          schema: z.object({
            replies: z.array(z.string()), memory_summary: z.string(), current_state: z.string(),
          }),
          system: ROLEPLAY_RULES,
          timeout_secs: 180,
        },
      );
      const replies: Array<{ id: number; text: string; createdAt: string }> = [];
      for (const text of out.replies.map((t) => t.trim()).filter(Boolean).slice(0, 3)) {
        const [row] = await db.insert(schema.messages)
          .values({ characterId: c.id, role: "character", text }).returning();
        if (row) replies.push({ id: row.id, text: row.text, createdAt: row.createdAt.toISOString() });
      }
      let state: Record<string, unknown> = {};
      try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* ignore */ }
      state.current_state = out.current_state;
      await db.update(schema.characters)
        .set({ memorySummary: out.memory_summary.slice(0, 600), stateJson: JSON.stringify(state) })
        .where(eq(schema.characters.id, c.id));
      ctx.invalidateQueries();
      return { replies };
    },
  }),

  toggleLike: defineAction({
    description: "给一条朋友圈动态点赞或取消点赞。",
    request: z.object({ momentId: z.number().int().positive() }),
    response: z.object({ userLiked: z.boolean(), likeCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [m] = await db.select().from(schema.moments).where(eq(schema.moments.id, args.momentId));
      if (!m) throw new Error("动态不存在");
      const liked = m.userLiked !== 1;
      const likeCount = Math.max(0, m.likeCount + (liked ? 1 : -1));
      await db.update(schema.moments).set({ userLiked: liked ? 1 : 0, likeCount })
        .where(eq(schema.moments.id, m.id));
      ctx.invalidateQueries();
      return { userLiked: liked, likeCount };
    },
  }),

  commentMoment: defineAction({
    description: "评论一条动态，好友会按人设自然回应。",
    request: z.object({
      momentId: z.number().int().positive(),
      text: z.string().trim().min(1).max(500),
    }),
    response: z.object({ replied: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [m] = await db.select().from(schema.moments).where(eq(schema.moments.id, args.momentId));
      if (!m) throw new Error("动态不存在");
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, m.characterId));
      await db.insert(schema.comments).values({ momentId: m.id, author: "user", text: args.text });
      ctx.invalidateQueries();
      if (!c) return { replied: false };
      const prior = await db.select().from(schema.comments)
        .where(eq(schema.comments.momentId, m.id)).orderBy(asc(schema.comments.id));
      try {
        const out = await ctx.inference.complete(
          `你的资料：\n${characterContext(c)}\n\n你发了一条朋友圈：「${m.text}」${m.location ? `（地点：${m.location}）` : ""}\n评论区：\n${prior.map((x) => `${x.author === "user" ? "用户" : c.name}：${x.text}`).join("\n")}\n\n用户刚评论了最后一条。以${c.name}身份决定是否回复：should_reply 多数为 true，偶尔忙或没话说可为 false；reply 为回复内容，口语自然，一两句。`,
          {
            schema: z.object({ should_reply: z.boolean(), reply: z.string() }),
            system: ROLEPLAY_RULES,
            timeout_secs: 120,
          },
        );
        if (out.should_reply && out.reply.trim()) {
          await db.insert(schema.comments).values({
            momentId: m.id, author: "character", characterId: c.id, text: out.reply.trim(),
          });
          ctx.invalidateQueries();
          return { replied: true };
        }
      } catch { /* comment kept; reply simply absent */ }
      return { replied: false };
    },
  }),

  catchUp: defineAction({
    description: "按真实离线时长补生成好友们的新动态（打开应用时调用）。",
    request: z.object({}),
    response: z.object({ newMoments: z.number(), proactiveFrom: z.string().nullable() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const now = Date.now();
      if (!s.lastVisitAt) {
        await db.update(schema.settings).set({ lastVisitAt: new Date(now) }).where(eq(schema.settings.id, 1));
        return { newMoments: 0, proactiveFrom: null };
      }
      const elapsedH = (now - s.lastVisitAt.getTime()) / 3600_000;
      if (elapsedH < 4) return { newMoments: 0, proactiveFrom: null };
      const chars = await db.select().from(schema.characters);
      if (chars.length === 0) return { newMoments: 0, proactiveFrom: null };
      const windowH = Math.min(elapsedH, 72);
      const count = Math.max(1, Math.min(8, Math.round(windowH / 8)));
      const recent = await db.select().from(schema.moments)
        .orderBy(desc(schema.moments.createdAt)).limit(30);
      // Proactive messages are restrained: only if the user enabled them,
      // only after a long absence, and only from friends the user has
      // actually chatted with — never from a stranger who just added them.
      const userMsgRows = await db.select().from(schema.messages)
        .where(eq(schema.messages.role, "user"));
      const chattedIds = new Set(userMsgRows.map((m) => m.characterId));
      const proactiveEligible = chars.filter((c) => chattedIds.has(c.id));
      const wantProactive = s.proactive === 1 && elapsedH >= 10 && proactiveEligible.length > 0;
      const out = await ctx.inference.complete(
        `现在是北京时间 ${new Date(now).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}。用户离开了约 ${Math.round(elapsedH)} 小时。好友们在这段时间里照常生活，请为他们生成 ${count} 条新朋友圈动态（分布在不同好友身上，潜水型少发、活跃型多发；hours_ago 在 0.3 到 ${Math.round(windowH)} 之间，内容与那个时间点匹配，深夜不发正午内容；不要重复他们最近发过的内容）。

好友资料：
${chars.map((c) => `【id=${c.id}】\n${characterContext(c)}`).join("\n\n")}

他们最近的动态（避免重复）：${recent.map((m) => m.text).join(" / ") || "无"}
${wantProactive ? `\n另外，只能从这些已经和用户聊过天的好友里（id：${proactiveEligible.map((c) => c.id).join("、")}）挑一位最自然的人选，主动给用户发一条消息（proactive：character_id 与 text，口语，像想起什么事随手发的，不要汇报式；熟悉程度以真实聊天记录为准，不要编造加好友之前的交情）。没聊过的好友绝不能主动发消息。` : "\nproactive 填 null。"}

每条动态输出 character_id、text、hours_ago、location、photo_scene（配图场景或 null）、like_count。`,
        {
          schema: z.object({
            moments: z.array(momentGen.extend({ character_id: z.number() })),
            proactive: z.object({ character_id: z.number(), text: z.string() }).nullable(),
          }),
          system: `${PERSONA_RULES}\n${ROLEPLAY_RULES}`,
          timeout_secs: 240,
        },
      );
      let inserted = 0;
      const validIds = new Set(chars.map((c) => c.id));
      for (const m of out.moments.slice(0, 10)) {
        if (!validIds.has(m.character_id)) continue;
        await db.insert(schema.moments).values({
          characterId: m.character_id, text: m.text, location: m.location,
          photoPrompt: m.photo_scene,
          likeCount: Math.max(0, Math.min(30, Math.round(m.like_count))),
          createdAt: new Date(now - Math.max(0.2, Math.min(windowH, m.hours_ago)) * 3600_000),
        });
        inserted++;
      }
      let proactiveFrom: string | null = null;
      if (wantProactive && out.proactive && proactiveEligible.some((c) => c.id === out.proactive?.character_id)) {
        await db.insert(schema.messages).values({
          characterId: out.proactive.character_id, role: "character",
          text: out.proactive.text, isRead: 0,
        });
        proactiveFrom = chars.find((c) => c.id === out.proactive?.character_id)?.name ?? null;
      }
      await db.update(schema.settings).set({ lastVisitAt: new Date(now) }).where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { newMoments: inserted, proactiveFrom };
    },
  }),

  updateSettings: defineAction({
    description: "更新设置：国外好友开关、主动联系开关、我的昵称。",
    request: z.object({
      foreignFriends: z.boolean().optional(),
      proactive: z.boolean().optional(),
      nickname: z.string().trim().min(1).max(20).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await getSettings(ctx);
      const patch: Partial<typeof schema.settings.$inferInsert> = {};
      if (args.foreignFriends !== undefined) patch.foreignFriends = args.foreignFriends ? 1 : 0;
      if (args.proactive !== undefined) patch.proactive = args.proactive ? 1 : 0;
      if (args.nickname !== undefined) patch.nickname = args.nickname;
      await db.update(schema.settings).set(patch).where(eq(schema.settings.id, 1));
      if (args.foreignFriends === false) {
        const pool = await db.select().from(schema.cards).where(eq(schema.cards.status, "pool"));
        for (const card of pool.filter((c) => c.country !== "中国")) {
          await db.update(schema.cards)
            .set({ status: "archived", purgeAt: new Date(Date.now() + 7 * 24 * 3600_000) })
            .where(eq(schema.cards.id, card.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteFriend: defineAction({
    description: "删除一位好友及其动态、评论与聊天记录。",
    request: z.object({ characterId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) return { ok: true };
      const myMoments = await db.select().from(schema.moments)
        .where(eq(schema.moments.characterId, c.id));
      if (myMoments.length) {
        await db.delete(schema.comments)
          .where(inArray(schema.comments.momentId, myMoments.map((m) => m.id)));
      }
      await db.delete(schema.moments).where(eq(schema.moments.characterId, c.id));
      await db.delete(schema.messages).where(eq(schema.messages.characterId, c.id));
      await db.delete(schema.characters).where(eq(schema.characters.id, c.id));
      if (c.avatarBlobKey) await ctx.blobs.delete(c.avatarBlobKey).catch(() => undefined);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clearArchive: defineAction({
    description: "立即清理已归档的卡片资料。",
    request: z.object({}),
    response: z.object({ cleared: z.number() }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const archived = await db.select().from(schema.cards)
        .where(eq(schema.cards.status, "archived"));
      for (const card of archived) {
        if (card.photoBlobKey) await ctx.blobs.delete(card.photoBlobKey).catch(() => undefined);
        await db.delete(schema.cards).where(eq(schema.cards.id, card.id));
      }
      ctx.invalidateQueries();
      return { cleared: archived.length };
    },
  }),

  exportData: defineAction({
    description: "导出全部好友、动态与聊天记录为 JSON 文本。",
    request: z.object({}),
    response: z.object({ json: z.string() }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters);
      const momentRows = await db.select().from(schema.moments).orderBy(asc(schema.moments.createdAt));
      const msgRows = await db.select().from(schema.messages).orderBy(asc(schema.messages.id));
      const data = {
        exportedAt: new Date().toISOString(),
        friends: chars.map((c) => ({
          id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
          occupation: c.occupation, intro: c.intro, signature: c.signature, tags: parseTags(c.tagsJson),
          profile: safeParse(c.profileJson), state: safeParse(c.stateJson),
          memorySummary: c.memorySummary,
          moments: momentRows.filter((m) => m.characterId === c.id)
            .map((m) => ({ text: m.text, location: m.location, createdAt: m.createdAt.toISOString() })),
          messages: msgRows.filter((m) => m.characterId === c.id)
            .map((m) => ({ role: m.role, text: m.text, createdAt: m.createdAt.toISOString() })),
        })),
      };
      return { json: JSON.stringify(data, null, 2) };
    },
  }),

  repairStrangerRelations: defineAction({
    description: "修正旧数据：把好友关系改回陌生人刚加好友，清理错误的主动开场白与假交情记忆（可重复执行）。",
    request: z.object({}),
    response: z.object({
      charactersFixed: z.number(),
      greetingsRemoved: z.number(),
      greetingsRewritten: z.number(),
      followUpsRemoved: z.number(),
      memoriesCleaned: z.number(),
    }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters);
      let charactersFixed = 0;
      let greetingsRemoved = 0;
      let greetingsRewritten = 0;
      let followUpsRemoved = 0;
      let memoriesCleaned = 0;
      for (const c of chars) {
        let profile: Record<string, unknown> = {};
        try { profile = JSON.parse(c.profileJson) as Record<string, unknown>; } catch { /* keep empty */ }
        const cleanedMemory = cleanMemorySummary(c.memorySummary);
        const patch: Partial<typeof schema.characters.$inferInsert> = {};
        if (profile.relationship_to_user !== STRANGER_RELATIONSHIP) {
          profile.relationship_to_user = STRANGER_RELATIONSHIP;
          patch.profileJson = JSON.stringify(profile);
          charactersFixed++;
        }
        if (cleanedMemory !== c.memorySummary) {
          patch.memorySummary = cleanedMemory;
          memoriesCleaned++;
        }
        if (Object.keys(patch).length > 0) {
          await db.update(schema.characters).set(patch).where(eq(schema.characters.id, c.id));
        }
        const msgs = await db.select().from(schema.messages)
          .where(eq(schema.messages.characterId, c.id)).orderBy(asc(schema.messages.id));
        const firstUserIdx = msgs.findIndex((m) => m.role === "user");
        if (firstUserIdx === -1) {
          // Never chatted: every character message here was unsolicited.
          for (const m of msgs) {
            await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
            greetingsRemoved++;
          }
        } else {
          // User already replied: keep the thread, but any character
          // message before the user's first message was a generated
          // unsolicited opener — replace it with a plain stranger hello
          // (it may claim a prior acquaintance in ways regexes miss).
          const neutral = `你好呀，我是${c.name}，刚加上好友。`;
          let kept = false;
          for (const m of msgs.slice(0, firstUserIdx)) {
            if (!kept) {
              kept = true;
              if (m.text !== neutral) {
                await db.update(schema.messages)
                  .set({ text: neutral, isRead: 1 })
                  .where(eq(schema.messages.id, m.id));
                greetingsRewritten++;
              }
            } else {
              await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
              greetingsRemoved++;
            }
          }
          // Follow-up replies in the very first exchange that carry on
          // the fabricated acquaintance ("你那天说…", "上次标题…") go
          // too: at that point there is no shared history to refer to.
          // Later messages may legitimately reference real conversation.
          const userIdxs = msgs
            .map((m, i) => (m.role === "user" ? i : -1))
            .filter((i) => i >= 0);
          const secondUserIdx = userIdxs[1] ?? msgs.length;
          for (const m of msgs.slice(firstUserIdx + 1, secondUserIdx)) {
            if (m.role === "character" && FALSE_ACQUAINTANCE.test(m.text)) {
              await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
              followUpsRemoved++;
            }
          }
        }
      }
      ctx.invalidateQueries();
      return { charactersFixed, greetingsRemoved, greetingsRewritten, followUpsRemoved, memoriesCleaned };
    },
  }),

  resetAll: defineAction({
    description: "清空全部数据，回到首次打开状态。",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.comments);
      await db.delete(schema.messages);
      await db.delete(schema.moments);
      await db.delete(schema.applications);
      await db.delete(schema.cards);
      await db.delete(schema.characters);
      await db.update(schema.settings)
        .set({ bootstrapped: 0, lastVisitAt: null })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

function safeParse(json: string): unknown {
  try { return JSON.parse(json) as unknown; } catch { return null; }
}

async function finishAccept(
  ctx: Ctx,
  applicationId: number,
  card: typeof schema.cards.$inferSelect,
): Promise<{ applicationId: number; status: "accepted" | "failed"; characterId: number | null }> {
  const db = ctx.db<typeof schema>();
  try {
    let seed: Seed;
    try {
      const sk = JSON.parse(card.skeletonJson) as { seed: Seed };
      seed = sk.seed;
    } catch {
      seed = {
        age: card.age, gender: card.gender, city: card.city, country: card.country,
        occupation: card.occupation, personality: "", rhythm: "", postStyle: "", worry: "",
      };
    }
    const people = await generateProfiles(ctx, [seed], "2-3");
    const p = people[0];
    if (!p) throw new Error("资料生成为空");
    // keep the card's public identity so the person matches the card the user picked
    p.name = card.name;
    p.intro = card.intro;
    p.appearance = card.appearance || p.appearance;
    const character = await insertCharacter(ctx, seed, p, card.photoUrl, card.photoBlobKey);
    await db.update(schema.applications)
      .set({ status: "accepted", characterId: character.id, resolvedAt: new Date(), error: null })
      .where(eq(schema.applications.id, applicationId));
    await db.update(schema.cards).set({ status: "consumed" }).where(eq(schema.cards.id, card.id));
    ctx.invalidateQueries();
    return { applicationId, status: "accepted", characterId: character.id };
  } catch (e) {
    const message = e instanceof Error ? e.message : "生成失败";
    await db.update(schema.applications)
      .set({ status: "failed", error: message })
      .where(eq(schema.applications.id, applicationId));
    ctx.invalidateQueries();
    return { applicationId, status: "failed", characterId: null };
  }
}

