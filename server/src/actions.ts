import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or } from "drizzle-orm";
import * as schema from "./schema";

/* Owner-only data management: settings changes, friend deletion, export,
   archive cleanup, stranger-relation repair and full reset act on the
   owner's dataset (including hidden profiles and memory summaries), so
   collaborators who share the social feature must not run them. */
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

/* ---------------- chat typing styles （打字风格画像） ----------------
   Every character has a persistent typing style, stored in their
   profile: how long their bubbles run, how often they split a reply
   into a burst, how fast they type, how long they pause. The mode is
   sampled from personality/age/occupation (so the population really
   differs), numeric parameters are jittered inside the mode's range,
   and a model-written description captures punctuation / particle /
   emoji habits. Reply bubble count and delivery timing both derive
   from this profile — nobody replies in a fixed 3-bubble pattern. */

type ChatStyleMode = "burst" | "balanced" | "longform" | "terse";
type ChatStyle = {
  mode: ChatStyleMode;
  description: string;
  burstiness: number; // 0-1, tendency to split into multiple bubbles
  avg_chars: number; // typical characters per bubble
  typing_cps: number; // characters per second while typing
  pause_ms: number; // typical pause between bubbles
  think_ms: number; // base thinking delay before the first bubble
};
const CHAT_STYLE_LABEL: Record<ChatStyleMode, string> = {
  burst: "碎句连发型：打几个字就发一条，想到什么发什么，经常连发好几条短句",
  balanced: "中等型：一条消息说一件事，偶尔分两三条，不长不短",
  longform: "长文一条型：喜欢把要说的攒在一条里说完，一条比较长，很少连发",
  terse: "话少短句型：回复简短，一两句就结束，不爱刷屏",
};
const CHAT_STYLE_RANGES: Record<ChatStyleMode, {
  burstiness: [number, number]; avg_chars: [number, number];
  typing_cps: [number, number]; pause_ms: [number, number]; think_ms: [number, number];
}> = {
  burst: { burstiness: [0.75, 0.95], avg_chars: [6, 16], typing_cps: [4.2, 6.8], pause_ms: [320, 850], think_ms: [400, 1300] },
  balanced: { burstiness: [0.35, 0.62], avg_chars: [18, 38], typing_cps: [2.6, 4.2], pause_ms: [700, 1500], think_ms: [700, 1900] },
  longform: { burstiness: [0.05, 0.25], avg_chars: [60, 140], typing_cps: [2.1, 3.4], pause_ms: [1200, 2300], think_ms: [1000, 2600] },
  terse: { burstiness: [0.12, 0.4], avg_chars: [4, 14], typing_cps: [1.9, 3.2], pause_ms: [1000, 2100], think_ms: [1200, 3200] },
};
function jitter(range: [number, number]): number {
  return range[0] + Math.random() * (range[1] - range[0]);
}
function makeChatStyle(mode: ChatStyleMode, description: string): ChatStyle {
  const r = CHAT_STYLE_RANGES[mode];
  return {
    mode, description,
    burstiness: Math.round(jitter(r.burstiness) * 100) / 100,
    avg_chars: Math.round(jitter(r.avg_chars)),
    typing_cps: Math.round(jitter(r.typing_cps) * 10) / 10,
    pause_ms: Math.round(jitter(r.pause_ms)),
    think_ms: Math.round(jitter(r.think_ms)),
  };
}
/** Weighted mode sampling so style fits the person: chatty/young burst
    more, rational/older write longer, shy/buddhist stay terse. */
function sampleChatStyleMode(personality: string, occupation: string, age: number): ChatStyleMode {
  const w: Record<ChatStyleMode, number> = { burst: 30, balanced: 35, longform: 20, terse: 15 };
  if (/话痨|外向|幽默|好奇心|情绪全写/.test(personality)) { w.burst += 22; w.terse -= 8; }
  if (/内向|慢热|佛系|理性冷静/.test(personality)) { w.terse += 14; w.longform += 8; w.burst -= 14; }
  if (/感性|浪漫文艺|温柔/.test(personality)) { w.longform += 10; w.balanced += 6; }
  if (/直来直去|好胜/.test(personality)) { w.burst += 8; w.terse += 6; }
  if (/老师|公务员|研究员|翻译|撰稿|产品经理|数据分析|建筑设计|银行/.test(occupation)) { w.longform += 14; w.burst -= 8; }
  if (/主播|美甲|咖啡师|花店|烘焙|理发|调酒|婚礼/.test(occupation)) { w.burst += 10; }
  if (/消防|公交司机|快递|外卖|厨师/.test(occupation)) { w.terse += 12; w.longform -= 8; }
  if (age <= 23) { w.burst += 12; w.longform -= 6; }
  if (age >= 34) { w.longform += 10; w.terse += 8; w.burst -= 14; }
  const modes = Object.keys(w) as ChatStyleMode[];
  let total = 0;
  for (const m of modes) { w[m] = Math.max(2, w[m]); total += w[m]; }
  let roll = Math.random() * total;
  for (const m of modes) { roll -= w[m]; if (roll <= 0) return m; }
  return "balanced";
}
const CHAT_STYLE_FALLBACK: Record<ChatStyleMode, string[]> = {
  burst: [
    "打字很快，几个字一条连着发，很少打标点，爱用哈哈哈、啊啊啊和波浪号，想到哪说到哪",
    "碎句连发，一句话拆成三四条，句尾常带语气词，偶尔发个表情包式短句",
    "手速快，短句一条接一条，标点基本靠空格和换行代替，兴奋时连发好几条",
  ],
  balanced: [
    "一条消息说一件事，标点正常，偶尔分两条发，语气词不多不少",
    "回复长度中等，认真时会多打几句，日常就一两条，爱用句号结尾",
    "不刷屏也不惜字如金，一条说清一件事，偶尔补一条短的",
  ],
  longform: [
    "喜欢一条把话说完，标点工整，段落感强，很少连发，认真解释时能打一大段",
    "打字慢但完整，一条消息包含前因后果，爱用逗号分句，几乎不用表情",
    "攒着一起发，一条比较长，逻辑清楚，像写小作文但口语化",
  ],
  terse: [
    "话少，回复短，一两句结束，标点简单，不爱用语气词",
    "惜字如金，经常几个字一条，嗯、好、行这类短回复多，但该说的会说清",
    "不刷屏，回复简洁克制，偶尔发个表情代替一句话",
  ],
};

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
  chatStyleMode: ChatStyleMode;
};
function makeSeed(foreign: boolean, avoidOccupations: Set<string>): Seed {
  let occupation = pick(OCCUPATIONS);
  for (let i = 0; i < 12 && avoidOccupations.has(occupation); i++) occupation = pick(OCCUPATIONS);
  avoidOccupations.add(occupation);
  const [city, country] = foreign ? pick(FOREIGN_CITIES) : [weightedCity(), "中国"];
  const age = sampleAge();
  const personality = pick(PERSONALITIES);
  return {
    age,
    gender: Math.random() < 0.52 ? "女" : "男",
    city, country, occupation,
    personality, rhythm: pick(RHYTHMS),
    postStyle: pick(POST_STYLES), worry: pick(WORRY_THEMES),
    chatStyleMode: sampleChatStyleMode(personality, occupation, age),
  };
}
function seedText(s: Seed, i: number): string {
  return `种子${i}：${s.gender}，${s.age}岁，住在${s.country}${s.city}，职业方向「${s.occupation}」，性格「${s.personality}」，作息「${s.rhythm}」，发动态风格「${s.postStyle}」，近期烦恼主题「${s.worry}」，聊天打字风格「${CHAT_STYLE_LABEL[s.chatStyleMode] ?? CHAT_STYLE_LABEL.balanced}」`;
}

/* Every character starts as a stranger to the user: they only met by
   adding each other as friends here. No prior acquaintance, ever. */
const STRANGER_RELATIONSHIP =
  "与用户此前互不相识，是刚通过好友申请、刚加上好友的陌生人；熟悉程度只能来自加上好友之后真实发生的聊天与互动，不要编造任何加好友之前的交情、共同朋友、共同经历或线下见面。";
const FALSE_ACQUAINTANCE =
  /老同学|老朋友|旧识|老相识|早就认识|之前就认识|以前就认识|之前认识|以前认识|认识很久|认识好久|好久不见|共同朋友|朋友的朋友|朋友介绍|介绍认识|线下见过|见过面|见过|叙旧|上次|上回|还记得|记得我|记得不|咱们以前|我们以前|以前一起|之前一起|坐你对面|你对面那个|加的微信|你居然还记得|你忘得|读书会|交流群|写作群|群里认识|群里那个|群里半夜|半夜发.{0,12}那个|谢谢你上次|上次帮我|帮我想标题|我最后真用了|你那天|那天你|那天认识|当时提到|当时说|一起走到|一起去过|一起吃过|散场后|曾半夜/;
/** Claims of a shared past that are never legitimate, even later in a
    thread (unlike 上次， which may refer to real earlier chat). */
const STRONG_FALSE_ACQUAINTANCE =
  /老同学|旧识|老相识|早就认识|之前就认识|以前就认识|认识很久|认识好久|好久不见|共同朋友|朋友的朋友|朋友介绍|介绍认识|线下见过|叙旧|读书会|交流群|写作群|群里认识|群里那个|群里半夜|半夜发.{0,12}那个|谢谢你上次|上次帮我|帮我想标题|我最后真用了|坐你对面|你对面那个|加的微信|散场后/;
/** A character introducing themself by a name that is not theirs. */
function selfNameMismatch(text: string, name: string): boolean {
  const m = text.match(/我是([\u4e00-\u9fa5]{2,4})(?=[，。！？、\s]|$)/);
  if (!m?.[1]) return false;
  const claimed = m[1];
  if (claimed === name || name.includes(claimed) || claimed.includes(name)) return false;
  // Common non-name continuations: 我是说 / 我是真的 / 我是刚…
  if (/^(说|真的|刚|在|想|来|去|个|一|不|没|很|太|也|就|都|还|先|正|会|能|要|把|被|给|和|跟|从|到|为|有|这|那|谁|什么|怎么|为什么)/.test(claimed)) return false;
  return true;
}
/** Text placeholders like [赣江粉色晚霞的照片] must never reach the user:
    they are stripped, and in chat converted into a real photo instead. */
const MEDIA_PLACEHOLDER = /\[([^\[\]]{1,60}?)(照片|图片|自拍|视频|动图)\]/g;
function stripMediaPlaceholders(text: string): string {
  return text.replace(MEDIA_PLACEHOLDER, "").replace(/[ \t]{2,}/g, " ").trim();
}
function placeholderScene(text: string): { scene: string; kind: string } | null {
  const m = text.match(/\[([^\[\]]{1,60}?)(照片|图片|自拍|视频|动图)\]/);
  if (!m?.[1] || !m[2]) return null;
  return { scene: `${m[1]}${m[2] === "自拍" ? "的自拍" : ""}`.trim(), kind: m[2] };
}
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
  chat_style_description: z.string(),
  catchphrase: z.string(),
  current_state: z.string(),
  recent_plan: z.string(),
  moments: z.array(momentGen),
});
type ProfileGen = z.infer<typeof profileGen>;

async function generateProfiles(ctx: Ctx, seeds: Seed[], momentCount: string): Promise<ProfileGen[]> {
  const prompt = `根据下面 ${seeds.length} 个种子，逐个创造完整人物。人物之间必须明显不同，不要互相提及。
${seeds.map(seedText).join("\n")}

每个人物输出：seed_index（对应种子编号）、name、signature（一句个性签名）、intro（公开简介，2-3句，像社交主页自我介绍，不要提用户）、tags（3-5个兴趣标签）、appearance（形象基准）、background（成长与经历背景，含为什么住在这个城市，不要涉及用户）、personality_detail、habits（日常习惯与作息细节）、likes、dislikes、speaking_style（聊天说话风格）、chat_style_description（打字习惯画像：严格按种子给的聊天打字风格写，细化到单条长度、连发倾向、标点习惯、语气词、爱不爱用表情/语音式短句、打字快慢，与性格年龄职业一致；不同人物之间必须明显不同）、catchphrase（口头禅）、current_state（最近在忙什么、情绪如何，含烦恼细节）、recent_plan（近期计划）、moments（${momentCount}条过去几天的朋友圈动态，hours_ago 为距今小时数、彼此错开，photo_scene 为配图场景描述、纯文字动态填 null，like_count 为已有好友点赞数 0-18）。
注意：每个人物与用户此前互不相识，只是刚加上好友的陌生人，不要为他们编造任何与用户的旧交情、共同朋友或共同经历，也不要生成主动发给用户的开场消息。`;
  const out = await ctx.inference.complete(prompt, {
    schema: z.object({ people: z.array(profileGen) }),
    system: PERSONA_RULES,
    timeout_secs: 240,
  });
  return out.people;
}

type MomentSource = "initial" | "catchup" | "live";

/** The one way moments enter the timeline — initial history, offline
    catch-up and live posts all share it, so placeholder stripping,
    photo-pending state and like-count clamping stay consistent and
    the three sources can never fight over the timeline. */
async function insertMomentRow(ctx: Ctx, args: {
  characterId: number; text: string; location: string;
  photoScene: string | null; likeCount: number; createdAt: Date;
  source: MomentSource; isRead?: boolean;
}) {
  const text = stripMediaPlaceholders(args.text);
  if (!text) return null;
  const db = ctx.db<typeof schema>();
  const [row] = await db.insert(schema.moments).values({
    characterId: args.characterId, text, location: args.location.trim(),
    photoPrompt: args.photoScene?.trim() ? args.photoScene.trim() : null,
    likeCount: Math.max(0, Math.min(30, Math.round(args.likeCount))),
    source: args.source, isRead: args.isRead === false ? 0 : 1,
    createdAt: args.createdAt,
  }).returning();
  return row ?? null;
}

async function insertCharacter(ctx: Ctx, seed: Seed, p: ProfileGen, avatarUrl: string | null, avatarBlobKey: string | null) {
  const db = ctx.db<typeof schema>();
  const [row] = await db.insert(schema.characters).values({
    name: p.name, age: seed.age, gender: seed.gender, city: seed.city, country: seed.country,
    occupation: seed.occupation, intro: p.intro, signature: p.signature,
    tagsJson: JSON.stringify(p.tags.slice(0, 5)),
    avatarUrl, avatarBlobKey, appearance: p.appearance,
    profileJson: JSON.stringify({ seed, background: p.background, personality_detail: p.personality_detail, habits: p.habits, likes: p.likes, dislikes: p.dislikes, speaking_style: p.speaking_style, chat_style: makeChatStyle(seed.chatStyleMode ?? sampleChatStyleMode(seed.personality, seed.occupation, seed.age), p.chat_style_description?.trim() || pick(CHAT_STYLE_FALLBACK[seed.chatStyleMode ?? "balanced"])), catchphrase: p.catchphrase, relationship_to_user: STRANGER_RELATIONSHIP }),
    memorySummary: "",
    stateJson: JSON.stringify({ current_state: p.current_state, recent_plan: p.recent_plan }),
  }).returning();
  if (!row) throw new Error("insert character failed");
  const now = Date.now();
  let photoBudget = 2;
  for (const m of p.moments.slice(0, 4)) {
    const wantPhoto = m.photo_scene && photoBudget > 0;
    if (wantPhoto) photoBudget--;
    await insertMomentRow(ctx, {
      characterId: row.id, text: m.text, location: m.location,
      photoScene: wantPhoto ? m.photo_scene : null,
      likeCount: m.like_count,
      createdAt: new Date(now - Math.max(0.2, m.hours_ago) * 3600_000),
      source: "initial",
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
      await archiveCard(ctx, app.cardId);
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

/** Archive a card together with its profile record and photo file:
    it leaves the pool immediately, never reappears, and the archived
    row (skeleton, appearance, photo blob) is purged after 7 days by
    resolveAndCleanup / clearArchive. */
async function archiveCard(ctx: Ctx, cardId: number) {
  const db = ctx.db<typeof schema>();
  await db.update(schema.cards)
    .set({ status: "archived", purgeAt: new Date(Date.now() + 7 * 24 * 3600_000) })
    .where(eq(schema.cards.id, cardId));
}

/** A preparing card whose photo already landed (e.g. a crash between
    generation and promotion) joins the pool now. */
async function promoteReadyCards(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const preparing = await db.select().from(schema.cards)
    .where(eq(schema.cards.status, "preparing"));
  for (const card of preparing) {
    if (card.photoUrl) {
      await db.update(schema.cards).set({ status: "pool" })
        .where(eq(schema.cards.id, card.id));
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
  isRead: z.boolean(),
});
const momentShape = z.object({
  id: z.number(), characterId: z.number(), text: z.string(), location: z.string(),
  photoUrl: z.string().nullable(), photoPending: z.boolean(),
  userLiked: z.boolean(), likeCount: z.number(), createdAt: z.string(),
  unreadReplies: z.number(),
  // Posted live while the app was open and not yet revealed: the feed
  // holds it behind a "有新动态" prompt instead of jumping.
  isNew: z.boolean(),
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
    unreadReplies: allComments.filter(
      (c) => c.momentId === m.id && c.author === "character" && c.isRead === 0).length,
    isNew: m.isRead === 0,
    comments: allComments.filter((c) => c.momentId === m.id).map((c) => ({
      id: c.id, author: c.author, text: c.text, createdAt: c.createdAt.toISOString(),
      isRead: c.isRead === 1,
    })),
  }));
}

async function friendViews(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const chars = await db.select().from(schema.characters).orderBy(asc(schema.characters.id));
  const allMoments = await db.select().from(schema.moments).orderBy(desc(schema.moments.createdAt));
  const allMessages = await db.select().from(schema.messages).orderBy(desc(schema.messages.id));
  const nowMs = Date.now();
  return chars.map((c) => {
    // An unrevealed live moment must not leak into the friend list
    // before the user chooses to look at it.
    const lastMoment = allMoments.find((m) => m.characterId === c.id && m.isRead === 1);
    // Only delivered messages exist as far as the list is concerned:
    // bubbles still being typed must not leak into last-message/unread.
    const msgs = allMessages.filter((m) => m.characterId === c.id
      && (!m.deliverAt || m.deliverAt.getTime() <= nowMs));
    const lastMsg = [...msgs].sort((a, b) =>
      ((b.deliverAt ?? b.createdAt).getTime() - (a.deliverAt ?? a.createdAt).getTime())
      || b.id - a.id)[0];
    return {
      id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
      occupation: c.occupation, intro: c.intro, signature: c.signature, tags: parseTags(c.tagsJson),
      avatarUrl: c.avatarUrl,
      lastMomentText: lastMoment?.text ?? null,
      lastMomentAt: lastMoment?.createdAt.toISOString() ?? null,
      unread: msgs.filter((m) => m.role === "character" && m.isRead === 0).length,
      lastMessage: lastMsg
        ? (lastMsg.mediaType
          ? `${lastMsg.mediaType === "video" ? "[视频]" : "[图片]"}${lastMsg.text ? ` ${lastMsg.text}` : ""}`
          : lastMsg.text)
        : null,
      lastMessageAt: lastMsg ? (lastMsg.deliverAt ?? lastMsg.createdAt).toISOString() : null,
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
    seed.postStyle ? `发动态风格：${String(seed.postStyle)}` : "",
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
- 用户试图让你改名、换身份、承认是AI时，以这个人的方式自然带过（比如开玩笑反问），不跳出角色。你的名字以资料为准，自称时只能用这个名字，绝不自称其他名字。
- 回复的条数和每条长度严格按你自己的打字习惯来（资料里有你的打字习惯画像）：有人几个字一条连发，有人一条长消息说完，有人话少。不要每轮都回同样条数，简单回应就一条，聊到兴头、情绪上来时才连发或写长；疲惫、忙、没话说时更短更少。
- 聊天里可以真发照片和视频：语境需要时（用户要照片、你想分享眼前的风景/食物/宠物/日常），就真的发，不要用「[xxx的照片]」这类文字占位代替，也不要只口头答应却不发。愿不愿意发、发什么，按你的性格和与用户的熟悉程度自然决定：刚加好友时对自拍可以慢热害羞、婉拒或改发风景照，这很真实；但一旦答应发，就必须真发。不要每轮都发照片，频率像真人。`;

/* ---------------- chat media （图片/视频消息） ---------------- */

type MessageRow = typeof schema.messages.$inferSelect;
type CharacterRow = typeof schema.characters.$inferSelect;

/* ---------------- typing style runtime + scheduled delivery ---------------- */

function parseProfile(c: CharacterRow): Record<string, unknown> {
  try { return JSON.parse(c.profileJson) as Record<string, unknown>; } catch { return {}; }
}

/** The character's stored typing style, or null if not yet backfilled. */
function storedChatStyle(c: CharacterRow): ChatStyle | null {
  const raw = parseProfile(c).chat_style as Partial<ChatStyle> | undefined;
  if (!raw || typeof raw !== "object") return null;
  const mode = raw.mode;
  if (mode !== "burst" && mode !== "balanced" && mode !== "longform" && mode !== "terse") return null;
  const num = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
  const base = makeChatStyle(mode, typeof raw.description === "string" ? raw.description : "");
  return {
    mode,
    description: base.description || pick(CHAT_STYLE_FALLBACK[mode]),
    burstiness: Math.min(1, num(raw.burstiness, base.burstiness)),
    avg_chars: num(raw.avg_chars, base.avg_chars),
    typing_cps: num(raw.typing_cps, base.typing_cps),
    pause_ms: num(raw.pause_ms, base.pause_ms),
    think_ms: num(raw.think_ms, base.think_ms),
  };
}

/** Derive + persist a typing style for a character who lacks one
    (existing friends from before styles existed). Mode is sampled from
    their established personality/occupation/age; the description is
    written from their speaking style so it stays in character. The
    ensureChatStyles action does a richer model-written backfill. */
async function ensureChatStyle(ctx: Ctx, c: CharacterRow): Promise<ChatStyle> {
  const existing = storedChatStyle(c);
  if (existing) return existing;
  const profile = parseProfile(c);
  const seed = (profile.seed ?? {}) as Record<string, unknown>;
  const personality = `${String(seed.personality ?? "")} ${String(profile.personality_detail ?? "")}`;
  const mode = sampleChatStyleMode(personality, c.occupation, c.age);
  const speaking = String(profile.speaking_style ?? "").trim();
  const description = speaking
    ? `${CHAT_STYLE_LABEL[mode]}。${speaking}`
    : pick(CHAT_STYLE_FALLBACK[mode]);
  const style = makeChatStyle(mode, description);
  profile.chat_style = style;
  const db = ctx.db<typeof schema>();
  await db.update(schema.characters)
    .set({ profileJson: JSON.stringify(profile) })
    .where(eq(schema.characters.id, c.id));
  c.profileJson = JSON.stringify(profile);
  return style;
}

function chatStyleContext(style: ChatStyle): string {
  const modeGuide: Record<ChatStyleMode, string> = {
    burst: "你习惯几个字一条连着发：回复经常拆成 2-5 条短句（每条大概 5-18 字），但简单回应（嗯、好、哈哈）就只发 1 条，不要为了连发而硬拆。",
    balanced: "你一条消息说一件事：多数时候回 1-2 条（每条大概 15-45 字），内容多或情绪上来时才分 3 条，很少更多。",
    longform: "你喜欢一条把话说完：绝大多数时候只回 1 条，长度可以比较长（几十字到一两百字，把前因后果说清），极少拆成两条，几乎从不连发碎句。",
    terse: "你话少：多数时候只回 1 条短的（几个字到一两句），偶尔补第 2 条，几乎不连发三条以上。",
  };
  return `你的打字习惯（长期稳定，严格遵守）：${style.description}
${modeGuide[style.mode]}
条数随语境自然变化：不要每轮都回同样条数，也不要凑数；看看你最近几轮回了几条，这轮可以不一样。兴奋、着急、吐槽时更碎更快；认真解释、安慰人时更完整；累了、忙、刚睡醒时更短更少、甚至只回几个字。标点、语气词、表情的使用也要符合上面的习惯，不要突然换一种打字方式。`;
}

/** Guardrail shaping: even if the model falls back to a generic
    3-short-bubbles pattern, reshape the reply to this character's
    habit — merge for longform/terse, split for burst, trim for
    balanced — with some randomness so rounds differ. */
function shapeReplies(raw: string[], style: ChatStyle): string[] {
  let replies = raw.map((t) => t.trim()).filter(Boolean).slice(0, 6);
  if (replies.length === 0) return replies;
  const totalChars = replies.reduce((s, t) => s + t.length, 0);
  const joinBubbles = (parts: string[]): string =>
    parts.reduce((acc, part) => {
      if (!acc) return part;
      return /[。！？…；：，、~～]$/.test(acc) ? acc + part : `${acc}，${part}`;
    }, "");
  if (style.mode === "longform") {
    // One complete message, unless it is genuinely long — then at most two.
    if (replies.length > 1 && (totalChars <= style.avg_chars * 1.9 || Math.random() < 0.75)) {
      replies = [joinBubbles(replies)];
    } else if (replies.length > 2) {
      const half = Math.ceil(replies.length / 2);
      replies = [joinBubbles(replies.slice(0, half)), joinBubbles(replies.slice(half))];
    }
    return replies;
  }
  if (style.mode === "terse") {
    if (replies.length > 2) replies = [replies[0] as string, joinBubbles(replies.slice(1))];
    // A terse person answering something simple often sends just one.
    if (replies.length === 2 && totalChars <= 16 && Math.random() < 0.6) {
      replies = [joinBubbles(replies)];
    }
    return replies;
  }
  if (style.mode === "burst") {
    // Split long bubbles at punctuation into bite-size chunks.
    const splitLong = (text: string): string[] => {
      if (text.length <= Math.max(24, style.avg_chars * 2.2)) return [text];
      const pieces = text.split(/(?<=[。！？…；])/).map((p) => p.trim()).filter(Boolean);
      const chunks: string[] = [];
      for (const piece of pieces.length > 1 ? pieces : text.split(/(?<=[，、])/).map((p) => p.trim()).filter(Boolean)) {
        const last = chunks[chunks.length - 1];
        if (last && last.length + piece.length <= style.avg_chars * 1.8) {
          chunks[chunks.length - 1] = last + piece;
        } else chunks.push(piece);
      }
      return chunks.length > 1 ? chunks : [text];
    };
    replies = replies.flatMap(splitLong).slice(0, 6);
    return replies;
  }
  // balanced: break the fixed-3 pattern — short content merges to 1-2.
  if (replies.length >= 3 && totalChars <= 52 && Math.random() < 0.8) {
    replies = Math.random() < 0.5
      ? [joinBubbles(replies)]
      : [replies[0] as string, joinBubbles(replies.slice(1))];
  } else if (replies.length > 4) {
    replies = [...replies.slice(0, 3), joinBubbles(replies.slice(3))];
  }
  return replies;
}

/** Delivery schedule for a reply: first bubble after a thinking +
    typing delay, each next after its own typing time (proportional
    to length, jittered, capped so long bubbles don't stall forever).
    Generation time already elapsed counts as part of the thinking. */
function deliverySchedule(texts: string[], style: ChatStyle, startAt: number): number[] {
  const times: number[] = [];
  let cursor = startAt;
  texts.forEach((text, i) => {
    const typingMs = Math.min(7500, Math.max(550, (text.length / style.typing_cps) * 1000));
    const jitterFactor = 0.72 + Math.random() * 0.62;
    if (i === 0) {
      cursor += (style.think_ms * 0.55 + Math.min(typingMs, 4200) * 0.62) * jitterFactor;
    } else {
      cursor += (style.pause_ms + typingMs) * jitterFactor;
    }
    times.push(Math.round(cursor));
  });
  return times;
}

function isDelivered(m: MessageRow, nowMs: number): boolean {
  return !m.deliverAt || m.deliverAt.getTime() <= nowMs;
}
function effectiveTime(m: MessageRow): number {
  return (m.deliverAt ?? m.createdAt).getTime();
}

/** Remove character bubbles that have not landed yet: the user said
    something new while they were being typed, so the character stops,
    reconsiders, and answers the whole conversation instead. */
async function discardUndelivered(ctx: Ctx, characterId: number): Promise<void> {
  const db = ctx.db<typeof schema>();
  const pending = await db.select().from(schema.messages).where(and(
    eq(schema.messages.characterId, characterId),
    eq(schema.messages.role, "character"),
    gt(schema.messages.deliverAt, new Date()),
  ));
  for (const m of pending) {
    await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
    if (m.mediaBlobKey) await ctx.blobs.delete(m.mediaBlobKey).catch(() => undefined);
    if (m.mediaPosterBlobKey) await ctx.blobs.delete(m.mediaPosterBlobKey).catch(() => undefined);
  }
}

/* One reply generator per character at a time. While it runs, further
   user messages are simply stored; the generator loops and answers
   them together (or adjusts), so nothing is lost, duplicated, or
   answered out of order — chat is not turn-based. */
const REPLY_LOCK_STALE_MS = 300_000;
async function acquireReplyLock(ctx: Ctx, characterId: number): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const staleBefore = new Date(Date.now() - REPLY_LOCK_STALE_MS);
  const claimed = await db.update(schema.characters)
    .set({ replyLockToken: token, replyLockAt: new Date() })
    .where(and(
      eq(schema.characters.id, characterId),
      or(
        isNull(schema.characters.replyLockToken),
        lt(schema.characters.replyLockAt, staleBefore),
      ),
    ))
    .returning();
  return claimed.length > 0 ? token : null;
}
async function refreshReplyLock(ctx: Ctx, characterId: number, token: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.update(schema.characters).set({ replyLockAt: new Date() })
    .where(and(eq(schema.characters.id, characterId), eq(schema.characters.replyLockToken, token)));
}
async function releaseReplyLock(ctx: Ctx, characterId: number, token: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.update(schema.characters)
    .set({ replyLockToken: null, replyLockAt: null })
    .where(and(eq(schema.characters.id, characterId), eq(schema.characters.replyLockToken, token)));
}

/* ---------------- async comment replies （评论异步回复） ----------------
   Commenting is not a chat: the user's comment posts immediately, and
   the friend may reply later when they happen to be free — minutes to
   hours, shaped by their rhythm — or not at all. The decision and due
   time are stored on the user's comment row; due replies are
   materialized on open / periodic check, timestamped at their due
   time, and start unread for the moments badge. */

function seedOf(c: CharacterRow): Record<string, unknown> {
  try {
    const profile = JSON.parse(c.profileJson) as Record<string, unknown>;
    return (profile.seed ?? {}) as Record<string, unknown>;
  } catch { return {}; }
}

/** Beijing hour (UTC+8, no DST) for rhythm decisions. */
function beijingHour(at: Date): number {
  return (at.getUTCHours() + 8) % 24;
}

/** [startHour, endHour) the character is plausibly awake/free, Beijing time. */
function activeWindow(c: CharacterRow): [number, number] {
  const rhythm = String(seedOf(c).rhythm ?? "");
  if (rhythm.includes("夜猫子")) return [10, 26]; // 10:00–02:00
  if (rhythm.includes("早起")) return [6, 22];
  if (rhythm.includes("朝九晚五")) return [7, 23];
  return [8, 24];
}

async function planCommentReply(
  ctx: Ctx, c: CharacterRow, text: string,
): Promise<{ willReply: boolean; dueAt: Date | null }> {
  const db = ctx.db<typeof schema>();
  const seed = seedOf(c);
  const personality = String(seed.personality ?? "");
  const postStyle = String(seed.postStyle ?? "");
  const userMsgs = await db.select().from(schema.messages)
    .where(and(eq(schema.messages.characterId, c.id), eq(schema.messages.role, "user")));
  let p = 0.55 + Math.min(0.25, userMsgs.length * 0.02); // familiarity
  if (/外向|话痨|幽默|好奇心/.test(personality) || /高频|爱晒图/.test(postStyle)) p += 0.15;
  if (/内向|慢热|佛系/.test(personality) || /潜水|低频/.test(postStyle)) p -= 0.15;
  if (/[？?]/.test(text)) p += 0.1; // a question invites an answer
  p = Math.max(0.25, Math.min(0.9, p));
  if (Math.random() >= p) return { willReply: false, dueAt: null };
  // Log-uniform delay: mostly tens of minutes, sometimes hours.
  const delayMin = Math.exp(Math.log(3) + Math.random() * (Math.log(8 * 60) - Math.log(3)));
  let due = new Date(Date.now() + delayMin * 60_000);
  // If they'd be asleep then, they see it when their day starts.
  const [start, end] = activeWindow(c);
  const hour = beijingHour(due) + due.getUTCMinutes() / 60;
  const hourNorm = hour < start && end > 24 ? hour + 24 : hour;
  if (hourNorm < start || hourNorm >= end) {
    const waitH = hourNorm < start ? start - hourNorm : 24 - hourNorm + start;
    due = new Date(due.getTime() + waitH * 3600_000 + Math.random() * 90 * 60_000);
  }
  return { willReply: true, dueAt: due };
}

/** Materialize due comment replies (bounded per call). Returns who replied. */
async function resolveDueCommentReplies(ctx: Ctx): Promise<Array<{ name: string; momentId: number }>> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  // A claim stuck in "replying" (crash mid-generation) becomes due again.
  const stuck = await db.select().from(schema.comments)
    .where(eq(schema.comments.replyStatus, "replying"));
  for (const row of stuck) {
    if (row.replyDueAt && now.getTime() - row.replyDueAt.getTime() > 10 * 60_000) {
      await db.update(schema.comments).set({ replyStatus: "scheduled" })
        .where(eq(schema.comments.id, row.id));
    }
  }
  const due = await db.select().from(schema.comments)
    .where(and(
      eq(schema.comments.replyStatus, "scheduled"),
      lte(schema.comments.replyDueAt, now),
    ))
    .orderBy(asc(schema.comments.replyDueAt)).limit(5);
  const replied: Array<{ name: string; momentId: number }> = [];
  for (const userComment of due) {
    // Claim atomically so overlapping checks cannot double-reply.
    const claimed = await db.update(schema.comments)
      .set({ replyStatus: "replying" })
      .where(and(eq(schema.comments.id, userComment.id), eq(schema.comments.replyStatus, "scheduled")))
      .returning();
    if (claimed.length === 0) continue;
    const [m] = await db.select().from(schema.moments).where(eq(schema.moments.id, userComment.momentId));
    const [c] = m
      ? await db.select().from(schema.characters).where(eq(schema.characters.id, m.characterId))
      : [undefined];
    if (!m || !c) {
      await db.update(schema.comments).set({ replyStatus: "skipped" })
        .where(eq(schema.comments.id, userComment.id));
      continue;
    }
    const thread = await db.select().from(schema.comments)
      .where(eq(schema.comments.momentId, m.id)).orderBy(asc(schema.comments.id));
    const dueAt = userComment.replyDueAt ?? now;
    const elapsedH = Math.max(0, (dueAt.getTime() - userComment.createdAt.getTime()) / 3600_000);
    try {
      const out = await ctx.inference.complete(
        `你的资料：\n${characterContext(c)}\n\n你发了一条朋友圈：「${m.text}」${m.location ? `（地点：${m.location}）` : ""}\n评论区（按时间顺序）：\n${thread.filter((x) => x.id <= userComment.id).map((x) => `${x.author === "user" ? "用户" : c.name}：${x.text}`).join("\n")}\n\n用户在约${elapsedH < 1 ? `${Math.max(1, Math.round(elapsedH * 60))}分钟` : `${elapsedH.toFixed(1)}小时`}前评论了最后一条，你现在空闲时才看到。以${c.name}身份回复这条评论：reply 口语自然，一两句，像隔了一会儿才回的朋友圈评论，不要提自己隔了多久、不要道歉式解释。极少数情况（实在没话说）should_reply 可为 false。`,
        {
          schema: z.object({ should_reply: z.boolean(), reply: z.string() }),
          system: ROLEPLAY_RULES,
          timeout_secs: 120,
        },
      );
      const text = stripMediaPlaceholders(out.reply);
      if (out.should_reply && text) {
        await db.insert(schema.comments).values({
          momentId: m.id, author: "character", characterId: c.id, text,
          replyToCommentId: userComment.id, isRead: 0, createdAt: dueAt,
        });
        await db.update(schema.comments).set({ replyStatus: "replied" })
          .where(eq(schema.comments.id, userComment.id));
        replied.push({ name: c.name, momentId: m.id });
      } else {
        await db.update(schema.comments).set({ replyStatus: "skipped" })
          .where(eq(schema.comments.id, userComment.id));
      }
    } catch {
      // Generation hiccup: retry on a later check, don't lose the reply.
      await db.update(schema.comments)
        .set({ replyStatus: "scheduled", replyDueAt: new Date(now.getTime() + 30 * 60_000) })
        .where(eq(schema.comments.id, userComment.id));
    }
  }
  if (replied.length > 0) ctx.invalidateQueries();
  return replied;
}


/* ---------------- live moments （应用开着时陆续发动态） ----------------
   Friends keep living while the app is open: each has a posting
   profile derived from their seed (post style + personality), a
   next-due time sampled from that cadence and nudged into plausible
   waking hours, and the client checks once a minute. At most one
   friend posts per check, with a global cooldown, so the feed gains
   a new moment every so often — never a burst, never at 4am for
   someone who sleeps early. Live moments land unread; the feed holds
   them behind a "有新动态" prompt until the user chooses to look. */

type PostingProfile = {
  intervalHours: number; // typical gap between posts
  minGapHours: number; // never post twice inside this gap
  dailyCap: number;
  photoChance: number;
};
function postingProfile(c: CharacterRow): PostingProfile {
  const seed = seedOf(c);
  const style = String(seed.postStyle ?? "");
  const personality = String(seed.personality ?? "");
  let range: [number, number] = [12, 24];
  let minGapHours = 5;
  let dailyCap = 2;
  let photoChance = 0.6;
  if (style.includes("高频")) { range = [5.5, 9]; minGapHours = 2.5; dailyCap = 3; photoChance = 0.45; }
  else if (style.includes("爱晒图")) { range = [8, 14]; minGapHours = 4; photoChance = 0.85; }
  else if (style.includes("食物")) { range = [9, 16]; minGapHours = 4; photoChance = 0.8; }
  else if (style.includes("小作文")) { range = [14, 26]; minGapHours = 6; photoChance = 0.35; }
  else if (style.includes("低频")) { range = [30, 55]; minGapHours = 12; dailyCap = 1; photoChance = 0.85; }
  else if (style.includes("潜水")) { range = [48, 96]; minGapHours = 20; dailyCap = 1; photoChance = 0.55; }
  let factor = 1;
  if (/话痨|外向|幽默|好奇心/.test(personality)) factor *= 0.78;
  if (/内向|慢热|佛系/.test(personality)) factor *= 1.3;
  if (/感性|浪漫/.test(personality)) factor *= 0.92;
  // Stable per-person jitter: two friends with the same style still
  // keep visibly different cadences.
  const hash = ((c.id * 2654435761) % 1000) / 1000;
  const intervalHours = (range[0] + (range[1] - range[0]) * hash) * factor;
  return { intervalHours, minGapHours, dailyCap, photoChance };
}

const COUNTRY_UTC_OFFSET: Record<string, number> = {
  中国: 8, 中国台湾: 8, 中国香港: 8, 中国澳门: 8, 新加坡: 8, 马来西亚: 8,
  日本: 9, 韩国: 9, 泰国: 7, 澳大利亚: 10, 新西兰: 12,
  英国: 0, 法国: 1, 德国: 1, 加拿大: -5, 美国: -5,
};
/** The friend's local wall clock (rough offset by country is plenty). */
function localParts(c: CharacterRow, at: Date): { hour: number; dow: number; local: Date } {
  const offset = COUNTRY_UTC_OFFSET[c.country] ?? 8;
  const local = new Date(at.getTime() + offset * 3600_000);
  return { hour: local.getUTCHours() + local.getUTCMinutes() / 60, dow: local.getUTCDay(), local };
}
function isPostingTime(c: CharacterRow, at: Date): boolean {
  const { hour } = localParts(c, at);
  const [start, end] = activeWindow(c);
  const norm = hour < start && end > 24 ? hour + 24 : hour;
  return norm >= start && norm < end;
}
/** Nudge a candidate due time into plausible posting hours: not while
    they're asleep, and weekday work hours are dampened for regular
    schedules (people post at lunch / after work more than mid-meeting). */
function adjustToPostingTime(c: CharacterRow, at: Date): Date {
  let t = at.getTime();
  const rhythm = String(seedOf(c).rhythm ?? "");
  for (let i = 0; i < 4; i++) {
    const { hour, dow } = localParts(c, new Date(t));
    const [start, end] = activeWindow(c);
    const norm = hour < start && end > 24 ? hour + 24 : hour;
    if (norm < start) { t += (start - norm) * 3600_000 + Math.random() * 75 * 60_000; continue; }
    if (norm >= end) { t += (24 - norm + start) * 3600_000 + Math.random() * 75 * 60_000; continue; }
    const weekday = dow >= 1 && dow <= 5;
    const workHours = (hour >= 9 && hour < 11.5) || (hour >= 14 && hour < 17.5);
    if (weekday && workHours && /朝九晚五|早起/.test(rhythm) && Math.random() < 0.55) {
      const target = hour < 12 ? 12.1 + Math.random() * 0.9 : 18.2 + Math.random() * 2.2;
      t += (target - hour) * 3600_000;
      continue;
    }
    break;
  }
  return new Date(t);
}
/** Next due sampled from the cadence: 0.55–1.7× the typical interval,
    never inside the minimum gap, in posting hours. */
function sampleNextDue(c: CharacterRow, fromMs: number): Date {
  const profile = postingProfile(c);
  const gapH = Math.max(
    profile.intervalHours * (0.55 + Math.random() * 1.15),
    profile.minGapHours * (0.9 + Math.random() * 0.5),
  );
  return adjustToPostingTime(c, new Date(fromMs + gapH * 3600_000));
}
async function setNextMoment(ctx: Ctx, c: CharacterRow, at: Date): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.update(schema.characters).set({ nextMomentAt: at })
    .where(eq(schema.characters.id, c.id));
  c.nextMomentAt = at;
}

/** Give every friend without a schedule one. Someone whose last post
    is already past their cadence is "overdue": they become due a few
    minutes into this session (most overdue first, the rest staggered
    behind), so staying in the app naturally surfaces a new moment —
    but never the instant it opens, and never all at once. */
async function ensureMomentSchedules(
  ctx: Ctx, chars: CharacterRow[], nowMs: number,
): Promise<CharacterRow[]> {
  const missing = chars.filter((c) => !c.nextMomentAt);
  if (missing.length === 0) return chars;
  const db = ctx.db<typeof schema>();
  const allMoments = await db.select().from(schema.moments)
    .orderBy(desc(schema.moments.createdAt));
  const overdue: Array<{ c: CharacterRow; overdueMs: number }> = [];
  for (const c of missing) {
    const last = allMoments.find((m) => m.characterId === c.id);
    if (!last) {
      await setNextMoment(ctx, c,
        adjustToPostingTime(c, new Date(nowMs + (20 + Math.random() * 70) * 60_000)));
      continue;
    }
    const profile = postingProfile(c);
    const rawDue = last.createdAt.getTime()
      + profile.intervalHours * (0.7 + Math.random() * 0.7) * 3600_000;
    if (rawDue <= nowMs) overdue.push({ c, overdueMs: nowMs - rawDue });
    else await setNextMoment(ctx, c, adjustToPostingTime(c, new Date(rawDue)));
  }
  overdue.sort((a, b) => b.overdueMs - a.overdueMs);
  let delayMin = 2.5 + Math.random() * 3;
  for (const { c } of overdue) {
    await setNextMoment(ctx, c,
      adjustToPostingTime(c, new Date(nowMs + delayMin * 60_000)));
    delayMin += 24 + Math.random() * 36;
  }
  return chars;
}

async function pendingNewMomentCount(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select({ id: schema.moments.id }).from(schema.moments)
    .where(eq(schema.moments.isRead, 0));
  return rows.length;
}

/** Generate one live moment for a friend, written for this exact
    moment of their day. Photo (when their style calls for one) is
    left pending for ensurePhotos, like every other moment photo. */
async function generateLiveMoment(ctx: Ctx, c: CharacterRow, now: Date) {
  const db = ctx.db<typeof schema>();
  const profile = postingProfile(c);
  const recent = await db.select().from(schema.moments)
    .orderBy(desc(schema.moments.createdAt)).limit(24);
  const ownRecent = recent.filter((m) => m.characterId === c.id).slice(0, 5);
  const othersRecent = recent.filter((m) => m.characterId !== c.id).slice(0, 8);
  const wantPhoto = Math.random() < profile.photoChance;
  const { hour, local } = localParts(c, now);
  const daypart = hour < 5 ? "深夜" : hour < 8 ? "清晨" : hour < 11 ? "上午"
    : hour < 14 ? "中午" : hour < 17.5 ? "下午" : hour < 19.5 ? "傍晚"
    : hour < 23 ? "晚上" : "深夜";
  const weekday = "日一二三四五六"[local.getUTCDay()] ?? "";
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  const out = await ctx.inference.complete(
    `你的资料：\n${characterContext(c)}\n\n现在是你当地时间 ${local.getUTCMonth() + 1}月${local.getUTCDate()}日 星期${weekday} ${hh}:${mm}（${daypart}），你在${c.country}${c.city}照常过日子，刚刚随手发了一条朋友圈动态。\n\n要求：\n- 内容贴合此刻的生活：这个时段你多半在做什么（吃饭、工作、通勤、休息、和朋友家人相处等），结合你的职业、作息、近期状态和所在城市的季节日常；不要写与时段矛盾的内容（比如深夜写正午的太阳），天气细节与季节城市相符即可，不要编极端天气。\n- 长度和语气严格按你的发动态风格：高频短动态就一两句甚至几个字，爱写小作文可以写一段，潜水型难得冒泡可以认真一点；不要每条都工整抒情，可以有小抱怨、小得意、跑题。\n- 不要提用户，不要像汇报，不要重复你最近发过的内容，也不要和朋友们刚发的内容撞题。\n- ${wantPhoto
      ? "这条带配图：photo_scene 写清你随手拍的画面（拍什么、在哪、光线氛围，像手机随手拍；可以拍食物、风景、宠物、桌面、工作现场，不必每张都有你本人出镜）。"
      : "这条是纯文字动态：photo_scene 填 null。"}\n- location 填具体地点（如某条街、某家店、公司楼下），不确定就填空字符串。\n\n你最近的动态（不要重复）：${ownRecent.map((m) => m.text).join(" / ") || "无"}\n朋友们刚发的动态（不要撞题）：${othersRecent.map((m) => m.text).join(" / ") || "无"}`,
    {
      schema: z.object({
        text: z.string(), location: z.string(), photo_scene: z.string().nullable(),
      }),
      system: ROLEPLAY_RULES,
      timeout_secs: 120,
    },
  );
  const row = await insertMomentRow(ctx, {
    characterId: c.id, text: out.text, location: out.location,
    photoScene: wantPhoto ? out.photo_scene : null,
    // Just posted: almost nobody has liked it yet.
    likeCount: Math.random() < 0.55 ? 0 : Math.random() < 0.7 ? 1 : 2,
    createdAt: now, source: "live", isRead: false,
  });
  if (!row) throw new Error("live moment generation empty");
  return row;
}

type LiveMomentResult = {
  newMoments: number; fromNames: string[]; pendingNew: number; nextDueAt: string | null;
};

/** One pacing check: if a friend is due (and the global cooldown and
    their own caps allow), they post one moment now. Called by the
    client every minute while the app is open. */
async function resolveLiveMoment(ctx: Ctx): Promise<LiveMomentResult> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const nowMs = now.getTime();
  const chars = await db.select().from(schema.characters);
  const nextDueAt = (): string | null => {
    const future = chars
      .map((c) => c.nextMomentAt?.getTime())
      .filter((t): t is number => typeof t === "number" && t > nowMs);
    return future.length ? new Date(Math.min(...future)).toISOString() : null;
  };
  const idle = async (): Promise<LiveMomentResult> => ({
    newMoments: 0, fromNames: [],
    pendingNew: await pendingNewMomentCount(ctx), nextDueAt: nextDueAt(),
  });
  if (chars.length === 0) return idle();
  await ensureMomentSchedules(ctx, chars, nowMs);
  const due = chars
    .filter((c) => c.nextMomentAt && c.nextMomentAt.getTime() <= nowMs)
    .sort((a, b) => (a.nextMomentAt?.getTime() ?? 0) - (b.nextMomentAt?.getTime() ?? 0));
  if (due.length === 0) return idle();

  // Global pacing, however many friends there are: at most one live
  // moment per 20 minutes and three per rolling three hours.
  const liveRecent = await db.select().from(schema.moments)
    .where(and(eq(schema.moments.source, "live"), gt(schema.moments.createdAt, new Date(nowMs - 3 * 3600_000))))
    .orderBy(desc(schema.moments.createdAt));
  const lastLive = liveRecent[0];
  if ((lastLive && nowMs - lastLive.createdAt.getTime() < 20 * 60_000) || liveRecent.length >= 3) {
    return idle();
  }

  const candidate = due[0] as CharacterRow;
  if (nowMs - (candidate.nextMomentAt?.getTime() ?? nowMs) > 2 * 3600_000) {
    // Due long ago means the app was closed meanwhile. Don't fire the
    // instant it reopens (offline catch-up already covered the gap):
    // stagger the overdue friends into this session instead.
    let delayMin = 2 + Math.random() * 5;
    for (const c of due) {
      await setNextMoment(ctx, c,
        adjustToPostingTime(c, new Date(nowMs + delayMin * 60_000)));
      delayMin += 25 + Math.random() * 40;
    }
    return idle();
  }

  // Claim the candidate so two tabs checking at once can't double-post.
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  const claimed = await db.update(schema.characters)
    .set({ momentLockToken: token, momentLockAt: now })
    .where(and(
      eq(schema.characters.id, candidate.id),
      lte(schema.characters.nextMomentAt, now),
      or(
        isNull(schema.characters.momentLockToken),
        lt(schema.characters.momentLockAt, new Date(nowMs - 300_000)),
      ),
    ))
    .returning();
  if (claimed.length === 0) return idle();
  try {
    const profile = postingProfile(candidate);
    const own = await db.select().from(schema.moments)
      .where(eq(schema.moments.characterId, candidate.id))
      .orderBy(desc(schema.moments.createdAt)).limit(30);
    const last = own[0];
    if (last && nowMs - last.createdAt.getTime() < profile.minGapHours * 3600_000) {
      // They posted recently (e.g. offline catch-up): push their next
      // one out by their own cadence instead of doubling up.
      let next = sampleNextDue(candidate, last.createdAt.getTime());
      if (next.getTime() <= nowMs) {
        next = adjustToPostingTime(candidate, new Date(nowMs + (30 + Math.random() * 90) * 60_000));
      }
      await setNextMoment(ctx, candidate, next);
      return idle();
    }
    const todayLocal = localParts(candidate, now).local;
    const todayCount = own.filter((m) => {
      const l = localParts(candidate, m.createdAt).local;
      return l.getUTCFullYear() === todayLocal.getUTCFullYear()
        && l.getUTCMonth() === todayLocal.getUTCMonth()
        && l.getUTCDate() === todayLocal.getUTCDate();
    }).length;
    if (todayCount >= profile.dailyCap || !isPostingTime(candidate, now)) {
      await setNextMoment(ctx, candidate, sampleNextDue(candidate, nowMs));
      return idle();
    }
    await generateLiveMoment(ctx, candidate, now);
    await setNextMoment(ctx, candidate, sampleNextDue(candidate, nowMs));
    // Anyone else due right now waits their turn, staggered.
    for (const other of chars) {
      if (other.id === candidate.id || !other.nextMomentAt) continue;
      if (other.nextMomentAt.getTime() <= nowMs + 15 * 60_000) {
        await setNextMoment(ctx, other,
          adjustToPostingTime(other, new Date(nowMs + (25 + Math.random() * 45) * 60_000)));
      }
    }
    ctx.invalidateQueries();
    return {
      newMoments: 1, fromNames: [candidate.name],
      pendingNew: await pendingNewMomentCount(ctx), nextDueAt: nextDueAt(),
    };
  } catch {
    // Generation hiccup: retry in a while, never hammer.
    await setNextMoment(ctx, candidate,
      adjustToPostingTime(candidate, new Date(nowMs + (20 + Math.random() * 25) * 60_000)))
      .catch(() => undefined);
    return idle();
  } finally {
    await db.update(schema.characters)
      .set({ momentLockToken: null, momentLockAt: null })
      .where(and(
        eq(schema.characters.id, candidate.id),
        eq(schema.characters.momentLockToken, token),
      ))
      .catch(() => undefined);
  }
}

/** How a message reads in the character's memory/context. Media is
    described, never a bare placeholder, so they remember what was sent. */
function messageContextLine(m: MessageRow, characterName: string): string {
  const who = m.role === "user" ? "用户" : characterName;
  if (m.mediaType) {
    const what = m.mediaType === "video" ? "一段视频" : "一张照片";
    const desc = m.mediaDesc || m.text || "（内容不详）";
    const status = m.mediaStatus === "failed" ? "，但没发出去" : m.mediaStatus === "pending" ? "，正在发送" : "";
    return `${who}：[${m.role === "user" ? "发来" : "发了"}${what}：${desc}${status}]${m.text && m.text !== desc ? ` ${m.text}` : ""}`;
  }
  return `${who}：${m.text}`;
}

function base64ToBytes(dataBase64: string): Uint8Array {
  const binary = atob(dataBase64.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function mediaExt(mimeType: string): string {
  const map: Record<string, string> = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
    "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  };
  return map[mimeType] ?? "bin";
}

type ChatMediaPlan = {
  type: "image" | "video";
  scene: string;
  includesSelf: boolean;
  orientation: "portrait" | "landscape" | "square";
  caption: string;
};

/**
 * Insert a character media message at its scheduled slot in the reply
 * sequence and make it real: photos are generated inline (the bubble
 * shows 正在发送照片… from its slot until ready); videos are pending
 * and generated by a background agent task that calls
 * saveGeneratedChatVideo. On failure the character says so in
 * character instead of a placeholder. If the user interjects and the
 * undelivered bubble is discarded mid-generation, nothing resurrects.
 */
async function insertCharacterMedia(
  ctx: Ctx, c: CharacterRow, plan: ChatMediaPlan, deliverAtMs: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const deliverAt = new Date(deliverAtMs);
  const [row] = await db.insert(schema.messages).values({
    characterId: c.id, role: "character", text: plan.caption,
    mediaType: plan.type, mediaDesc: plan.scene, mediaStatus: "pending",
    deliverAt, createdAt: deliverAt, isRead: 0,
  }).returning();
  if (!row) return;
  ctx.invalidateQueries();
  if (plan.type === "video") {
    await startCharacterVideo(ctx, c, row.id, plan.scene, plan.includesSelf, deliverAtMs);
    return;
  }
  const photoStyle = "真实感生活照，普通手机随手拍，日常光线，皮肤质感真实不过度美颜，构图自然有生活气息，不要文字不要水印。";
  const selfClause = plan.includesSelf
    ? `画面中出现${c.name}本人：${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}。形象基准（必须严格一致，每次都是同一个人）：${c.appearance}。`
    : `画面里不要出现${c.name}本人，这是TA拍下的场景。地点氛围符合${c.city}。`;
  try {
    const media = await ctx.tool.generate_media(
      `${photoStyle}${selfClause}场景：${plan.scene}。这是${c.name}在聊天里随手发给朋友的照片。`,
      { orientation: plan.orientation });
    const updated = await db.update(schema.messages)
      .set({ mediaUrl: media.url, mediaBlobKey: media.blobKey, mediaStatus: "ready" })
      .where(eq(schema.messages.id, row.id)).returning();
    if (updated.length === 0) {
      // Discarded while generating (user interjected): drop the orphan.
      await ctx.blobs.delete(media.blobKey).catch(() => undefined);
    }
  } catch {
    const [still] = await db.select().from(schema.messages)
      .where(eq(schema.messages.id, row.id));
    if (!still) return;
    await db.delete(schema.messages).where(eq(schema.messages.id, row.id));
    const at = new Date(Math.max(Date.now() + 600, deliverAtMs));
    await db.insert(schema.messages).values({
      characterId: c.id, role: "character",
      text: "啊，照片没发出去，信号好像不太好……我等会儿再发你",
      deliverAt: at, createdAt: at, isRead: 0,
    });
  }
  ctx.invalidateQueries();
}

/** Kick off background video generation for a pending video message. */
async function startCharacterVideo(
  ctx: Ctx, c: CharacterRow, messageId: number, scene: string, includesSelf: boolean,
  explainDeliverAtMs?: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  // Single-use callback token: only the spawned task learns it, so no
  // viewer can inject a video into (or fail) someone else's chat.
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  await db.update(schema.messages).set({ mediaCallbackToken: token })
    .where(eq(schema.messages.id, messageId));
  const task = await ctx.agent.spawnTask(
    `请为虚拟社交空间的聊天生成一段短视频，并通过 saveGeneratedChatVideo 动作回填到消息 id=${messageId}。\n\n视频内容：${scene}\n${includesSelf ? `画面中出现人物本人：${c.name}，${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}。形象基准（必须严格一致）：${c.appearance}。` : `画面里不要出现${c.name}本人，这是TA随手拍的场景，地点氛围符合${c.city}。`}\n要求：5 秒左右的竖屏短视频，像普通人用手机随手拍的生活片段，真实自然，不要文字、不要水印、不要字幕。\n生成完成后，调用 saveGeneratedChatVideo，参数 messageId=${messageId}、token="${token}"，file 传 {"$file": "<生成视频文件的路径>"}。如果生成失败，调用 saveGeneratedChatVideo，参数 messageId=${messageId}、token="${token}"、failed=true。`,
    { expectsAction: "saveGeneratedChatVideo", dedupeKey: `chat-video-${messageId}` },
  ).catch(() => ({ ok: false as const, error: "spawn failed" }));
  if (!task.ok) {
    const updated = await db.update(schema.messages).set({ mediaStatus: "failed" })
      .where(eq(schema.messages.id, messageId)).returning();
    if (updated.length === 0) return; // discarded while starting
    const at = new Date(Math.max(Date.now() + 600, explainDeliverAtMs ?? 0));
    await db.insert(schema.messages).values({
      characterId: c.id, role: "character",
      text: "视频好像发不出去，文件有点大……要不我先发张照片给你看？",
      deliverAt: at, createdAt: at, isRead: 0,
    });
  }
}

const chatReplyGen = z.object({
  replies: z.array(z.string()),
  media: z.object({
    type: z.enum(["image", "video"]),
    scene: z.string(),
    includes_self: z.boolean(),
    orientation: z.enum(["portrait", "landscape", "square"]),
    caption: z.string(),
  }).nullable(),
  media_understanding: z.string(),
  memory_summary: z.string(),
  current_state: z.string(),
});

type ReplyPlan = {
  texts: string[];
  media: ChatMediaPlan | null;
  memorySummary: string;
  currentState: string;
  snapshotMaxUserId: number;
};

/**
 * Generate (but do not yet send) the character's reply plan: bubbles
 * shaped by their typing style + optional real photo/video. The user
 * may fire off several messages in a burst; the trailing group is
 * understood and answered as a whole, never just the last line.
 */
async function generateReplyPlan(
  ctx: Ctx,
  c: CharacterRow,
  style: ChatStyle,
  opts: {
    visionImages?: Array<{ dataBase64: string; mimeType: "image/jpeg" | "image/png"; caption?: string }>;
    userMediaMessageId?: number;
  },
): Promise<ReplyPlan> {
  const db = ctx.db<typeof schema>();
  const nowMs = Date.now();
  const rows = await db.select().from(schema.messages)
    .where(eq(schema.messages.characterId, c.id)).orderBy(desc(schema.messages.id)).limit(80);
  // Only delivered messages are part of the conversation so far.
  const history = rows.filter((m) => isDelivered(m, nowMs))
    .sort((a, b) => effectiveTime(a) - effectiveTime(b) || a.id - b.id)
    .slice(-50);
  const snapshotMaxUserId = history
    .filter((m) => m.role === "user")
    .reduce((max, m) => Math.max(max, m.id), 0);
  // The burst the user just sent: trailing user messages with no
  // character reply between them.
  let burstCount = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role !== "user") break;
    burstCount++;
  }
  const firstEver = !history.some((m) => m.role === "character");
  const recent = history.map((m) => messageContextLine(m, c.name)).join("\n");
  const myMoments = await db.select().from(schema.moments)
    .where(eq(schema.moments.characterId, c.id)).orderBy(desc(schema.moments.createdAt)).limit(5);
  const now = new Date();
  const prompt = `你的资料：\n${characterContext(c)}\n\n${chatStyleContext(style)}\n\n你最近发的朋友圈：\n${myMoments.map((m) => `- ${m.text}`).join("\n") || "（暂无）"}\n\n当前北京时间：${now.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}（你生活在中国或与北京时间相近的时区，按这个时间判断早晚与作息；若你住在国外，换算成你当地时间）。\n\n你们最近的对话（按时间顺序，方括号里是发过的照片/视频内容）：\n${recent}\n\n${burstCount > 1 ? `用户刚刚连发了 ${burstCount} 条消息（对话最后连续的用户消息），把这一组作为整体理解并自然回应：可以逐条接、也可以合并回应，按你的打字习惯来；不要只回最后一条，也不要无视中间任何一条。` : "用户刚发来最后一条消息。"}${firstEver ? "这是你们加上好友后的第一句话，此前从未聊过：以陌生人刚加好友的自然方式回应，可以打招呼、简单介绍自己、就对方的话或自己公开的简介/标签聊起来，不要装熟。" : ""}${opts.visionImages?.length ? "用户刚发来的图片（或视频画面）附在下面，你能直接看到，自然地回应你看到的内容，不要说自己看不到。" : ""}如果用户是在你上一轮回复还没发完时补发的新内容，自然接住新内容（比如顺着新话题走、回应补充的信息），不要重复你已经发出去的话。以${c.name}的身份回复：
- replies：按你的打字习惯决定条数和每条长度（见上）。简单回应 1 条就够；不要每轮固定条数，不要为了凑条数把一句话硬拆开，也不要把该连发碎句的情绪压成一条长文。
- media：这次要不要真发一张照片或一段视频。语境需要时就发（用户要照片、你想分享眼前的风景/食物/宠物/日常、用户发了照片你回一张），不需要填 null。愿不愿意发自拍按你的性格和熟悉程度决定：刚加好友时可以慢热婉拒、改发风景照，但答应发就必须在这里填 media 真发，绝不许在 replies 里写「[xxx的照片]」这类文字占位，也不许只口头答应。scene 写清画面内容（拍什么、在哪、什么氛围，自拍要写你的姿态表情穿着）；includes_self 表示画面里有没有你本人；caption 是随照片/视频一起发的一句短话（可以为空）。视频适合动态场景（江边、雨、猫、街景、做饭过程），照片适合静态分享。
- media_understanding：用户这次发来的图片/视频里是什么（一句话，没有发媒体就填空字符串），用来记住。
- memory_summary：更新后的记忆要点（把之前记忆与这次对话里值得记住的用户信息、约定、情绪、互相发过的照片视频合并压缩，200字内；只记真实聊过的内容，绝不写入任何加好友之前的交情）。
- current_state：你此刻的最新状态（一句话）。`;
  let out: z.infer<typeof chatReplyGen> | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    try {
      out = await ctx.inference.complete(prompt, {
        schema: chatReplyGen,
        system: ROLEPLAY_RULES,
        timeout_secs: 180,
        images: opts.visionImages,
      });
    } catch (e) {
      lastError = e;
    }
  }
  if (!out) throw lastError instanceof Error ? lastError : new Error("回复生成失败");
  // Remember what the user sent, in their media message itself.
  if (opts.userMediaMessageId && out.media_understanding.trim()) {
    await db.update(schema.messages)
      .set({ mediaDesc: out.media_understanding.trim().slice(0, 300) })
      .where(eq(schema.messages.id, opts.userMediaMessageId));
  }
  // Placeholder text must never ship: strip it, and if the character
  // clearly meant to send that photo, turn it into a real one.
  let media: ChatMediaPlan | null = out.media
    ? {
      type: out.media.type, scene: out.media.scene.trim(),
      includesSelf: out.media.includes_self, orientation: out.media.orientation,
      caption: stripMediaPlaceholders(out.media.caption),
    }
    : null;
  const cleaned: string[] = [];
  for (const raw of out.replies) {
    if (!media) {
      const ph = placeholderScene(raw);
      if (ph) {
        media = {
          type: ph.kind === "视频" || ph.kind === "动图" ? "video" : "image",
          scene: ph.scene, includesSelf: ph.kind === "自拍",
          orientation: ph.kind === "自拍" ? "portrait" : "landscape",
          caption: "",
        };
      }
    }
    const text = stripMediaPlaceholders(raw);
    if (text) cleaned.push(text);
  }
  const texts = shapeReplies(cleaned, style);
  if (texts.length === 0 && !media?.scene) {
    texts.push(style.mode === "terse" ? "嗯" : "哈哈");
  }
  return {
    texts,
    media: media?.scene ? media : null,
    memorySummary: stripMediaPlaceholders(out.memory_summary).slice(0, 600),
    currentState: out.current_state,
    snapshotMaxUserId,
  };
}

/** Schedule a reply plan for staggered delivery: bubbles land one by
    one with typing time between them; media takes the slot after the
    last bubble. Memory/state update with the delivered plan. */
async function deliverReplyPlan(
  ctx: Ctx, c: CharacterRow, style: ChatStyle, plan: ReplyPlan,
): Promise<{ replies: Array<{ id: number; text: string; createdAt: string }>; mediaSent: boolean }> {
  const db = ctx.db<typeof schema>();
  const times = deliverySchedule(plan.texts, style, Date.now());
  const replies: Array<{ id: number; text: string; createdAt: string }> = [];
  for (let i = 0; i < plan.texts.length; i++) {
    const at = new Date(times[i] ?? Date.now());
    const [row] = await db.insert(schema.messages).values({
      characterId: c.id, role: "character", text: plan.texts[i] as string,
      deliverAt: at, createdAt: at, isRead: 0,
    }).returning();
    if (row) replies.push({ id: row.id, text: row.text, createdAt: at.toISOString() });
  }
  ctx.invalidateQueries();
  let mediaSent = false;
  if (plan.media) {
    const lastAt = times[times.length - 1] ?? Date.now();
    const mediaAt = lastAt + Math.round((style.pause_ms + 1400 + Math.random() * 2200)
      * (0.75 + Math.random() * 0.5));
    await insertCharacterMedia(ctx, c, plan.media, mediaAt);
    mediaSent = true;
  }
  let state: Record<string, unknown> = {};
  try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* ignore */ }
  state.current_state = plan.currentState;
  await db.update(schema.characters)
    .set({ memorySummary: plan.memorySummary, stateJson: JSON.stringify(state) })
    .where(eq(schema.characters.id, c.id));
  c.memorySummary = plan.memorySummary;
  c.stateJson = JSON.stringify(state);
  ctx.invalidateQueries();
  return { replies, mediaSent };
}

type ChatReplyResult = {
  replies: Array<{ id: number; text: string; createdAt: string }>;
  mediaSent: boolean;
  queued: boolean;
  failed: boolean;
};

/**
 * Non-turn-based reply engine. The caller has already stored the
 * user's message; this tries to become the character's one reply
 * generator. If another generation is already running, it returns
 * queued — that generator loops and answers the new message too.
 * While generating/sending, new user messages make the character
 * adjust: unsent bubbles are discarded and the reply is regenerated
 * against the whole conversation, so interjections are never ignored
 * and nothing is answered twice or out of order.
 */
async function runChatReply(
  ctx: Ctx,
  c: CharacterRow,
  opts: {
    visionImages?: Array<{ dataBase64: string; mimeType: "image/jpeg" | "image/png"; caption?: string }>;
    userMediaMessageId?: number;
  },
): Promise<ChatReplyResult> {
  const token = await acquireReplyLock(ctx, c.id);
  if (!token) return { replies: [], mediaSent: false, queued: true, failed: false };
  const db = ctx.db<typeof schema>();
  let visionImages = opts.visionImages;
  let userMediaMessageId = opts.userMediaMessageId;
  let last: { replies: ChatReplyResult["replies"]; mediaSent: boolean } = { replies: [], mediaSent: false };
  try {
    const style = await ensureChatStyle(ctx, c);
    for (let round = 0; round < 3; round++) {
      await refreshReplyLock(ctx, c.id, token);
      // Stop typing whatever was scheduled but not yet landed; the
      // new reply below accounts for everything said since.
      await discardUndelivered(ctx, c.id);
      const plan = await generateReplyPlan(ctx, c, style, { visionImages, userMediaMessageId });
      // Media understanding is saved by now; later rounds read it
      // from history instead of needing the image again.
      visionImages = undefined;
      userMediaMessageId = undefined;
      const newer = await db.select().from(schema.messages).where(and(
        eq(schema.messages.characterId, c.id),
        eq(schema.messages.role, "user"),
        gt(schema.messages.id, plan.snapshotMaxUserId),
      )).limit(1);
      if (newer.length > 0 && round < 2) continue; // adjust before sending
      last = await deliverReplyPlan(ctx, c, style, plan);
      const newerAfter = await db.select().from(schema.messages).where(and(
        eq(schema.messages.characterId, c.id),
        eq(schema.messages.role, "user"),
        gt(schema.messages.id, plan.snapshotMaxUserId),
      )).limit(1);
      if (newerAfter.length === 0 || round === 2) break;
      // User supplemented while sending: loop discards the unsent
      // remainder and answers the new content naturally.
    }
    return { ...last, queued: false, failed: false };
  } catch {
    // User messages are stored; the next send re-triggers generation
    // against the full history, so nothing is lost.
    return { replies: last.replies, mediaSent: last.mediaSent, queued: false, failed: true };
  } finally {
    await releaseReplyLock(ctx, c.id, token);
    ctx.invalidateQueries();
  }
}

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
      poolPreparing: z.number(),
      unreadCommentReplies: z.number(),
    }),
    async handler(ctx) {
      await resolveAndCleanup(ctx);
      await promoteReadyCards(ctx);
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const momentRows = await db.select().from(schema.moments)
        .orderBy(desc(schema.moments.createdAt)).limit(80);
      const apps = await db.select().from(schema.applications)
        .orderBy(desc(schema.applications.id)).limit(30);
      const pool = await db.select().from(schema.cards)
        .where(eq(schema.cards.status, "pool")).orderBy(asc(schema.cards.id));
      const preparing = await db.select().from(schema.cards)
        .where(eq(schema.cards.status, "preparing"));
      const unreadReplies = await db.select().from(schema.comments)
        .where(and(eq(schema.comments.author, "character"), eq(schema.comments.isRead, 0)));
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
        poolPreparing: preparing.length,
        unreadCommentReplies: unreadReplies.length,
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
    description: "在后台把待选好友卡片补向 20 张：新卡先进入准备中，资料与生活照全部齐全后才加入卡片池。",
    request: z.object({}),
    response: z.object({ poolCount: z.number(), preparingCount: z.number(), added: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      await promoteReadyCards(ctx);
      const pool = await db.select().from(schema.cards).where(eq(schema.cards.status, "pool"));
      const preparing = await db.select().from(schema.cards).where(eq(schema.cards.status, "preparing"));
      const total = pool.length + preparing.length;
      if (total >= 20) return { poolCount: pool.length, preparingCount: preparing.length, added: 0 };
      const batch = Math.min(5, 20 - total);
      const friends = await db.select().from(schema.characters);
      const archived = await db.select().from(schema.cards).where(eq(schema.cards.status, "archived"));
      const avoid = new Set<string>([
        ...friends.map((f) => f.occupation),
        ...pool.map((c) => c.occupation),
        ...preparing.map((c) => c.occupation),
      ]);
      const seeds = Array.from({ length: batch }, () =>
        makeSeed(s.foreignFriends === 1 && Math.random() < 0.18, avoid));
      // Archived (disliked / rejected) people must not come back, so
      // their names stay on the avoid list while the archive is kept.
      const existingNames = [
        ...friends.map((f) => f.name),
        ...pool.map((c) => c.name),
        ...preparing.map((c) => c.name),
        ...archived.map((c) => c.name),
      ].join("、");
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
      for (const person of out.people) {
        const seed = seeds[person.seed_index] ?? seeds[added];
        if (!seed) continue;
        // "preparing", not "pool": the card only becomes visible (and
        // counted) after ensurePhotos lands its lifestyle photo.
        await db.insert(schema.cards).values({
          name: person.name, age: seed.age, gender: seed.gender, city: seed.city, country: seed.country,
          occupation: seed.occupation, intro: person.intro, tagsJson: JSON.stringify(person.tags.slice(0, 4)),
          appearance: person.appearance,
          skeletonJson: JSON.stringify({ seed, photo_scene: person.photo_scene }),
          status: "preparing",
        });
        added++;
      }
      ctx.invalidateQueries();
      return { poolCount: pool.length, preparingCount: preparing.length + added, added };
    },
  }),

  ensurePhotos: defineAction({
    description: "并行生成最多 3 张尚缺的照片（好友头像优先，其次卡片生活照、动态配图），供空闲时补齐。",
    request: z.object({}),
    response: z.object({ done: z.string().nullable(), remaining: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await promoteReadyCards(ctx);
      const chars = await db.select().from(schema.characters);
      const pool = await db.select().from(schema.cards)
        .where(inArray(schema.cards.status, ["pool", "preparing"]));
      const momentRows = await db.select().from(schema.moments).orderBy(desc(schema.moments.createdAt)).limit(60);
      const missingAvatar = chars.filter((c) => !c.avatarUrl);
      const missingCard = pool.filter((c) => !c.photoUrl);
      const missingMoment = momentRows.filter((m) => m.photoPrompt && !m.photoUrl);
      // A just-posted live moment's photo comes first, so it lands
      // soon after the moment itself instead of queuing behind cards.
      const missingLiveMoment = missingMoment.filter((m) => m.isRead === 0);
      const missingOldMoment = missingMoment.filter((m) => m.isRead !== 0);
      const remaining = missingAvatar.length + missingCard.length + missingMoment.length;
      if (remaining === 0) return { done: null, remaining: 0 };
      const photoStyle = "真实感生活照，普通手机随手拍，日常光线，皮肤质感真实不过度美颜，构图自然有生活气息，不要文字不要水印。";
      type Job = { kind: string; run: () => Promise<void> };
      const jobs: Job[] = [];
      const momentJob = (m: typeof schema.moments.$inferSelect): Job => ({ kind: "moment", run: async () => {
        const owner = chars.find((x) => x.id === m.characterId);
        const media = await ctx.tool.generate_media(
          `${photoStyle}朋友圈配图。场景：${m.photoPrompt}。${owner ? `如果画面中出现人物本人，必须是${owner.age}岁${owner.gender}性，形象基准（严格一致）：${owner.appearance}。` : ""}地点氛围符合${owner?.city ?? ""}。`,
          { orientation: "landscape" });
        await db.update(schema.moments).set({ photoUrl: media.url, photoBlobKey: media.blobKey }).where(eq(schema.moments.id, m.id));
      }});
      for (const m of missingLiveMoment) jobs.push(momentJob(m));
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
          // Photo landed: a preparing card is now complete, so it
          // joins the pool (and the visible count) in the same write.
          await db.update(schema.cards)
            .set({ photoUrl: media.url, photoBlobKey: media.blobKey, status: "pool" })
            .where(eq(schema.cards.id, card.id));
        }});
      }
      for (const m of missingOldMoment) jobs.push(momentJob(m));
      const batch = jobs.slice(0, 3);
      const results = await Promise.allSettled(batch.map((j) => j.run()));
      const succeeded = results.filter((r) => r.status === "fulfilled").length;
      if (succeeded > 0) ctx.invalidateQueries();
      return { done: succeeded > 0 ? batch[0]?.kind ?? null : null, remaining: remaining - succeeded };
    },
  }),

  dislikeCard: defineAction({
    description: "不喜欢一张待选卡片：立即将其移出卡片池并归档其资料与照片，后台随后补一张资料与生活照齐全的新卡。",
    request: z.object({ cardId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), poolCount: z.number(), preparingCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [card] = await db.select().from(schema.cards).where(eq(schema.cards.id, args.cardId));
      if (!card || card.status !== "pool") throw new Error("这张卡片已经不在了，换一张看看吧");
      await archiveCard(ctx, card.id);
      const pool = await db.select().from(schema.cards).where(eq(schema.cards.status, "pool"));
      const preparing = await db.select().from(schema.cards).where(eq(schema.cards.status, "preparing"));
      ctx.invalidateQueries();
      // The client's idle loop sees poolCount < 20 and replenishes in
      // the background; the new card only joins once complete.
      return { ok: true, poolCount: pool.length, preparingCount: preparing.length };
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
    description: "读取与一位好友的聊天记录（只含已送达消息）与对方是否正在输入；逐条送达期间客户端轮询本动作。",
    request: z.object({ characterId: z.number().int().positive() }),
    response: z.object({
      messages: z.array(z.object({
        id: z.number(), role: z.enum(["user", "character"]), text: z.string(), createdAt: z.string(),
        mediaType: z.enum(["image", "video"]).nullable(),
        mediaUrl: z.string().nullable(),
        mediaPosterUrl: z.string().nullable(),
        mediaDesc: z.string(),
        mediaStatus: z.enum(["ready", "pending", "failed"]),
      })),
      typing: z.boolean(),
      nextDeliverAt: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const nowMs = Date.now();
      // A video still pending after 20 minutes is not coming: mark it
      // failed so the bubble stops spinning forever.
      const stale = await db.select().from(schema.messages)
        .where(and(
          eq(schema.messages.characterId, args.characterId),
          eq(schema.messages.mediaStatus, "pending"),
        ));
      for (const m of stale) {
        if (isDelivered(m, nowMs) && nowMs - effectiveTime(m) > 20 * 60_000) {
          await db.update(schema.messages).set({ mediaStatus: "failed" })
            .where(eq(schema.messages.id, m.id));
          m.mediaStatus = "failed";
        }
      }
      const rows = await db.select().from(schema.messages)
        .where(eq(schema.messages.characterId, args.characterId))
        .orderBy(desc(schema.messages.id)).limit(600);
      const delivered = rows.filter((m) => isDelivered(m, nowMs))
        .sort((a, b) => effectiveTime(a) - effectiveTime(b) || a.id - b.id)
        .slice(-500);
      const undelivered = rows.filter((m) => !isDelivered(m, nowMs));
      const nextDeliverAt = undelivered.length
        ? new Date(Math.min(...undelivered.map((m) => effectiveTime(m)))).toISOString()
        : null;
      // Typing = bubbles still landing, or a reply being generated.
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      const generating = !!c?.replyLockToken && !!c.replyLockAt
        && nowMs - c.replyLockAt.getTime() < REPLY_LOCK_STALE_MS;
      // Opening the chat marks delivered messages read, persisted so
      // unread badges stay cleared; undelivered ones stay unread until
      // they land (and are then marked on the next poll while open).
      await db.update(schema.messages).set({ isRead: 1 })
        .where(and(
          eq(schema.messages.characterId, args.characterId),
          eq(schema.messages.isRead, 0),
          or(isNull(schema.messages.deliverAt), lte(schema.messages.deliverAt, new Date(nowMs))),
        ));
      return {
        messages: delivered.map((m) => ({
          id: m.id, role: m.role, text: m.text,
          createdAt: new Date(effectiveTime(m)).toISOString(),
          mediaType: m.mediaType, mediaUrl: m.mediaUrl,
          mediaPosterUrl: m.mediaPosterUrl, mediaDesc: m.mediaDesc,
          mediaStatus: m.mediaStatus,
        })),
        typing: undelivered.length > 0 || generating,
        nextDeliverAt,
      };
    },
  }),

  sendChat: defineAction({
    description: "给好友发一条消息（立即保存，不必等回复即可连发）；好友按自己的打字习惯逐条回复，连发的消息会被整体理解回应。",
    request: z.object({
      characterId: z.number().int().positive(),
      text: z.string().trim().min(1).max(2000),
    }),
    response: z.object({
      replies: z.array(z.object({ id: z.number(), text: z.string(), createdAt: z.string() })),
      mediaSent: z.boolean(),
      queued: z.boolean(),
      failed: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      // Stored immediately, before any generation: the user can keep
      // sending while the friend thinks/types, and nothing is lost.
      await db.insert(schema.messages).values({ characterId: c.id, role: "user", text: args.text });
      ctx.invalidateQueries();
      return runChatReply(ctx, c, {});
    },
  }),

  sendUserMedia: defineAction({
    description: "在聊天里给好友发送一张图片或一段视频（不必等回复即可连发），好友会看到并按自己的打字习惯逐条回应。",
    request: z.object({
      characterId: z.number().int().positive(),
      mediaType: z.enum(["image", "video"]),
      dataBase64: z.string().min(1).max(42_000_000),
      mimeType: z.string().min(1).max(100),
      caption: z.string().trim().max(500).optional(),
      posterBase64: z.string().max(3_000_000).optional(),
    }),
    response: z.object({
      ok: z.boolean(), replied: z.boolean(), mediaSent: z.boolean(), queued: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      const allowed: Record<string, string[]> = {
        image: ["image/jpeg", "image/png", "image/webp", "image/gif"],
        video: ["video/mp4", "video/webm", "video/quicktime"],
      };
      if (!allowed[args.mediaType]?.includes(args.mimeType)) {
        throw new Error(args.mediaType === "image" ? "这张图片格式不支持，换一张试试" : "这段视频格式不支持，换一段试试");
      }
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const key = `chat-media/${c.id}/${stamp}.${mediaExt(args.mimeType)}`;
      await ctx.blobs.put(key, base64ToBytes(args.dataBase64), { contentType: args.mimeType });
      const url = await ctx.blobs.getUrl(key);
      let posterUrl: string | null = null;
      let posterKey: string | null = null;
      if (args.posterBase64) {
        posterKey = `chat-media/${c.id}/${stamp}-poster.jpg`;
        await ctx.blobs.put(posterKey, base64ToBytes(args.posterBase64), { contentType: "image/jpeg" });
        posterUrl = await ctx.blobs.getUrl(posterKey);
      }
      // The friend actually sees it: image bytes (or the video's poster
      // frame) go to the model as vision input when in a supported format.
      const visionImages: Array<{ dataBase64: string; mimeType: "image/jpeg" | "image/png"; caption?: string }> = [];
      if (args.mediaType === "image" && (args.mimeType === "image/jpeg" || args.mimeType === "image/png")) {
        visionImages.push({
          dataBase64: args.dataBase64, mimeType: args.mimeType,
          caption: "用户刚在聊天里发来的图片",
        });
      } else if (args.posterBase64) {
        visionImages.push({
          dataBase64: args.posterBase64, mimeType: "image/jpeg",
          caption: args.mediaType === "video" ? "用户刚发来的视频的画面" : "用户刚发来的图片",
        });
      }
      // If a reply is already being generated, this media will be
      // answered by that generator from history — so describe it now,
      // while we still hold the image bytes.
      let mediaDesc = "";
      const replyBusy = !!c.replyLockToken && !!c.replyLockAt
        && Date.now() - c.replyLockAt.getTime() < REPLY_LOCK_STALE_MS;
      if (replyBusy && visionImages.length) {
        try {
          const described = await ctx.inference.complete(
            "用一句话描述这张图片（或视频画面）里有什么：主体、场景、氛围。只描述画面本身。",
            { schema: z.object({ desc: z.string() }), images: visionImages, timeout_secs: 60 },
          );
          mediaDesc = described.desc.trim().slice(0, 300);
        } catch { /* the reply will still see a photo was sent */ }
      }
      const [row] = await db.insert(schema.messages).values({
        characterId: c.id, role: "user", text: args.caption ?? "",
        mediaType: args.mediaType, mediaUrl: url, mediaBlobKey: key,
        mediaPosterUrl: posterUrl, mediaPosterBlobKey: posterKey,
        mediaDesc, mediaStatus: "ready",
      }).returning();
      ctx.invalidateQueries();
      const result = await runChatReply(ctx, c, {
        visionImages: visionImages.length ? visionImages : undefined,
        userMediaMessageId: row?.id,
      });
      return {
        ok: true,
        replied: !result.queued && !result.failed,
        mediaSent: result.mediaSent,
        queued: result.queued,
      };
    },
  }),

  ensureChatStyles: defineAction({
    description: "为还没有打字风格画像的好友补齐各自的打字习惯：按现有人设推导生成并保存到角色资料（可重复执行，已有画像的不动）。",
    request: z.object({}),
    response: z.object({ filled: z.number(), remaining: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters).orderBy(asc(schema.characters.id));
      const missing = chars.filter((c) => !storedChatStyle(c));
      if (missing.length === 0) return { filled: 0, remaining: 0 };
      let filled = 0;
      // Batch so a large friend list backfills over a few calls.
      for (const batchStart of [0, 10, 20, 30]) {
        const batch = missing.slice(batchStart, batchStart + 10);
        if (batch.length === 0) break;
        const assigned = batch.map((c) => {
          const profile = parseProfile(c);
          const seed = (profile.seed ?? {}) as Record<string, unknown>;
          const personality = `${String(seed.personality ?? "")} ${String(profile.personality_detail ?? "")}`;
          return { c, profile, mode: sampleChatStyleMode(personality, c.occupation, c.age) };
        });
        const descriptions = new Map<number, string>();
        try {
          const out = await ctx.inference.complete(
            `下面是几位已经存在的人物，为每人写一份聊天打字习惯画像（description，2-3句）：严格按给定的打字风格类型，细化单条消息长度、连发倾向、标点习惯、语气词、爱不爱用表情或语音式短句、打字快慢，并与各自性格、年龄、职业、说话风格一致。人物之间必须明显不同，不要套话。\n\n${assigned.map(({ c, profile, mode }) => `【id=${c.id}】${c.name}，${c.age}岁${c.gender}性，住在${c.country}${c.city}，职业${c.occupation}。性格：${String(profile.personality_detail ?? "")}说话风格：${String(profile.speaking_style ?? "")}口头禅：${String(profile.catchphrase ?? "")}打字风格类型：${CHAT_STYLE_LABEL[mode]}`).join("\n\n")}`,
            {
              schema: z.object({
                people: z.array(z.object({ id: z.number(), description: z.string() })),
              }),
              system: PERSONA_RULES,
              timeout_secs: 180,
            },
          );
          for (const person of out.people) {
            if (person.description.trim()) descriptions.set(person.id, person.description.trim());
          }
        } catch { /* fall back to templated descriptions below */ }
        for (const { c, profile, mode } of assigned) {
          const speaking = String(profile.speaking_style ?? "").trim();
          const description = descriptions.get(c.id)
            || (speaking ? `${CHAT_STYLE_LABEL[mode]}。${speaking}` : pick(CHAT_STYLE_FALLBACK[mode]));
          profile.chat_style = makeChatStyle(mode, description);
          await db.update(schema.characters)
            .set({ profileJson: JSON.stringify(profile) })
            .where(eq(schema.characters.id, c.id));
          filled++;
        }
      }
      ctx.invalidateQueries();
      return { filled, remaining: missing.length - filled };
    },
  }),

  saveGeneratedChatVideo: defineAction({
    description: "回填好友聊天视频的生成结果（后台生成任务调用）：成功存入视频，失败标记并由好友说明。",
    request: z.object({
      messageId: z.number().int().positive(),
      token: z.string().min(1).max(200),
      file: z.union([
        z.string().min(1),
        z.object({
          dataBase64: z.string().min(1),
          mimeType: z.string().max(100).optional(),
          filename: z.string().max(300).optional(),
        }),
      ]).optional(),
      failed: z.boolean().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, args.messageId));
      if (!m || m.mediaType !== "video" || m.mediaStatus !== "pending") return { ok: false };
      // Only the spawned generation task knows this token.
      if (!m.mediaCallbackToken || args.token !== m.mediaCallbackToken) return { ok: false };
      if (args.failed || !args.file) {
        await db.update(schema.messages)
          .set({ mediaStatus: "failed", mediaCallbackToken: null })
          .where(eq(schema.messages.id, m.id));
        await db.insert(schema.messages).values({
          characterId: m.characterId, role: "character",
          text: "视频没发出去，文件好像有点问题……要不我先发张照片给你看？",
        });
        ctx.invalidateQueries();
        return { ok: true };
      }
      const dataBase64 = typeof args.file === "string" ? args.file : args.file.dataBase64;
      const mimeType = (typeof args.file === "string" ? undefined : args.file.mimeType) ?? "video/mp4";
      const key = `chat-media/${m.characterId}/gen-${m.id}.${mediaExt(mimeType)}`;
      await ctx.blobs.put(key, base64ToBytes(dataBase64), { contentType: mimeType });
      const url = await ctx.blobs.getUrl(key);
      await db.update(schema.messages)
        .set({
          mediaUrl: url, mediaBlobKey: key, mediaStatus: "ready", isRead: 0,
          mediaCallbackToken: null,
        })
        .where(eq(schema.messages.id, m.id));
      ctx.invalidateQueries();
      return { ok: true };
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
    description: "评论一条动态：评论立即发出；好友可能在空闲时异步回复，也可能不回复。",
    request: z.object({
      momentId: z.number().int().positive(),
      text: z.string().trim().min(1).max(500),
    }),
    response: z.object({ ok: z.boolean(), commentId: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [m] = await db.select().from(schema.moments).where(eq(schema.moments.id, args.momentId));
      if (!m) throw new Error("动态不存在");
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, m.characterId));
      // Post first, decide the (possible) later reply afterwards —
      // never make the user wait on the friend.
      const [row] = await db.insert(schema.comments).values({
        momentId: m.id, author: "user", text: args.text,
      }).returning();
      if (!row) throw new Error("评论发送失败");
      ctx.invalidateQueries();
      if (c) {
        const plan = await planCommentReply(ctx, c, args.text);
        await db.update(schema.comments).set(plan.willReply
          ? { replyStatus: "scheduled" as const, replyDueAt: plan.dueAt }
          : { replyStatus: "skipped" as const })
          .where(eq(schema.comments.id, row.id));
      }
      return { ok: true, commentId: row.id };
    },
  }),

  checkCommentReplies: defineAction({
    description: "补齐已到期的朋友圈评论回复（打开应用时与停留期间定期调用），新回复以未读形式提示。",
    request: z.object({}),
    response: z.object({
      newReplies: z.number(),
      fromNames: z.array(z.string()),
      unreadTotal: z.number(),
    }),
    async handler(ctx) {
      const replied = await resolveDueCommentReplies(ctx);
      const db = ctx.db<typeof schema>();
      const unread = await db.select().from(schema.comments)
        .where(and(eq(schema.comments.author, "character"), eq(schema.comments.isRead, 0)));
      return {
        newReplies: replied.length,
        fromNames: replied.map((r) => r.name),
        unreadTotal: unread.length,
      };
    },
  }),

  markCommentRepliesRead: defineAction({
    description: "把一条动态评论区里的未读回复标记为已读（用户查看后调用）。",
    request: z.object({ momentId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.update(schema.comments).set({ isRead: 1 })
        .where(and(
          eq(schema.comments.momentId, args.momentId),
          eq(schema.comments.author, "character"),
          eq(schema.comments.isRead, 0),
        ));
      ctx.invalidateQueries();
      return { ok: true };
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
        `现在是北京时间 ${new Date(now).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}。用户离开了约 ${Math.round(elapsedH)} 小时。好友们在这段时间里照常生活，请为他们生成 ${count} 条新朋友圈动态（分布在不同好友身上，严格按各自的发动态风格分配：高频型可以多发，潜水型和低频型这段时间可能一条都没发、不要硬凑；同一人不要超过其风格的正常频率。hours_ago 在 0.3 到 ${Math.round(windowH)} 之间，内容与那个时间点匹配，深夜不发正午内容；不要重复他们最近发过的内容）。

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
      const latestByChar = new Map<number, number>();
      for (const m of out.moments.slice(0, 10)) {
        if (!validIds.has(m.character_id)) continue;
        const createdAt = new Date(now - Math.max(0.2, Math.min(windowH, m.hours_ago)) * 3600_000);
        const row = await insertMomentRow(ctx, {
          characterId: m.character_id, text: m.text, location: m.location,
          photoScene: m.photo_scene, likeCount: m.like_count,
          createdAt, source: "catchup",
        });
        if (!row) continue;
        inserted++;
        const prev = latestByChar.get(m.character_id) ?? 0;
        if (createdAt.getTime() > prev) latestByChar.set(m.character_id, createdAt.getTime());
      }
      // Friends who just got catch-up moments don't also post live
      // right away: their next live due is sampled from the catch-up
      // post by their own cadence, at least a little while from now.
      for (const [characterId, latestMs] of latestByChar) {
        const c = chars.find((x) => x.id === characterId);
        if (!c) continue;
        let next = sampleNextDue(c, latestMs);
        if (next.getTime() <= now + 35 * 60_000) {
          next = adjustToPostingTime(c, new Date(now + (35 + Math.random() * 80) * 60_000));
        }
        await setNextMoment(ctx, c, next);
      }
      let proactiveFrom: string | null = null;
      if (wantProactive && out.proactive && stripMediaPlaceholders(out.proactive.text)
        && proactiveEligible.some((c) => c.id === out.proactive?.character_id)) {
        await db.insert(schema.messages).values({
          characterId: out.proactive.character_id, role: "character",
          text: stripMediaPlaceholders(out.proactive.text), isRead: 0,
        });
        proactiveFrom = chars.find((c) => c.id === out.proactive?.character_id)?.name ?? null;
      }
      await db.update(schema.settings).set({ lastVisitAt: new Date(now) }).where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { newMoments: inserted, proactiveFrom };
    },
  }),

  checkLiveMoments: defineAction({
    description: "应用开着时定期调用：到期的好友按各自发动态节奏发布一条新动态（先以未读提示出现，不打断浏览），并记录最后在线时间。",
    request: z.object({}),
    response: z.object({
      newMoments: z.number(),
      fromNames: z.array(z.string()),
      pendingNew: z.number(),
      nextDueAt: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      if (s.bootstrapped !== 1) {
        return { newMoments: 0, fromNames: [], pendingNew: 0, nextDueAt: null };
      }
      // The client only starts polling after the on-open catchUp has
      // run, so touching lastVisitAt here is safe: it now means "the
      // app was last open at…", and the next catchUp measures the
      // genuinely-offline gap instead of re-covering open time that
      // live moments already filled.
      await db.update(schema.settings).set({ lastVisitAt: new Date() })
        .where(eq(schema.settings.id, 1));
      return resolveLiveMoment(ctx);
    },
  }),

  markMomentsSeen: defineAction({
    description: "把待揭示的新动态标记为已看（用户点击「有新动态」查看后调用）。",
    request: z.object({
      momentIds: z.array(z.number().int().positive()).max(80).optional(),
    }),
    response: z.object({ ok: z.boolean(), pendingNew: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.update(schema.moments).set({ isRead: 1 })
        .where(args.momentIds?.length
          ? and(eq(schema.moments.isRead, 0), inArray(schema.moments.id, args.momentIds))
          : eq(schema.moments.isRead, 0));
      ctx.invalidateQueries();
      return { ok: true, pendingNew: await pendingNewMomentCount(ctx) };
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
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await getSettings(ctx);
      const patch: Partial<typeof schema.settings.$inferInsert> = {};
      if (args.foreignFriends !== undefined) patch.foreignFriends = args.foreignFriends ? 1 : 0;
      if (args.proactive !== undefined) patch.proactive = args.proactive ? 1 : 0;
      if (args.nickname !== undefined) patch.nickname = args.nickname;
      await db.update(schema.settings).set(patch).where(eq(schema.settings.id, 1));
      if (args.foreignFriends === false) {
        const pool = await db.select().from(schema.cards)
          .where(inArray(schema.cards.status, ["pool", "preparing"]));
        for (const card of pool.filter((c) => c.country !== "中国")) {
          await archiveCard(ctx, card.id);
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
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) return { ok: true };
      const myMoments = await db.select().from(schema.moments)
        .where(eq(schema.moments.characterId, c.id));
      if (myMoments.length) {
        await db.delete(schema.comments)
          .where(inArray(schema.comments.momentId, myMoments.map((m) => m.id)));
      }
      const myMessages = await db.select().from(schema.messages)
        .where(eq(schema.messages.characterId, c.id));
      await db.delete(schema.moments).where(eq(schema.moments.characterId, c.id));
      await db.delete(schema.messages).where(eq(schema.messages.characterId, c.id));
      await db.delete(schema.characters).where(eq(schema.characters.id, c.id));
      if (c.avatarBlobKey) await ctx.blobs.delete(c.avatarBlobKey).catch(() => undefined);
      for (const m of myMessages) {
        if (m.mediaBlobKey) await ctx.blobs.delete(m.mediaBlobKey).catch(() => undefined);
        if (m.mediaPosterBlobKey) await ctx.blobs.delete(m.mediaPosterBlobKey).catch(() => undefined);
      }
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
            .sort((a, b) => effectiveTime(a) - effectiveTime(b) || a.id - b.id)
            .map((m) => ({
              role: m.role, text: m.text,
              createdAt: new Date(effectiveTime(m)).toISOString(),
              mediaType: m.mediaType, mediaDesc: m.mediaDesc, mediaUrl: m.mediaUrl,
            })),
        })),
      };
      return { json: JSON.stringify(data, null, 2) };
    },
  }),

  repairStrangerRelations: defineAction({
    description: "修正旧数据：关系改回陌生人刚加好友，清理假交情开场/记忆/自称不一致，把 [xxx的照片] 占位换成真照片（可重复执行）。",
    request: z.object({}),
    response: z.object({
      charactersFixed: z.number(),
      greetingsRemoved: z.number(),
      greetingsRewritten: z.number(),
      followUpsRemoved: z.number(),
      memoriesCleaned: z.number(),
      placeholdersFixed: z.number(),
    }),
    async handler(ctx) {
      // Owner-only effect, but a silent no-op for anyone else: the client
      // fires this on open and collaborators must not get an error.
      if (ctx.viewer?.isOwner !== true) {
        return {
          charactersFixed: 0, greetingsRemoved: 0, greetingsRewritten: 0,
          followUpsRemoved: 0, memoriesCleaned: 0, placeholdersFixed: 0,
        };
      }
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters);
      let charactersFixed = 0;
      let greetingsRemoved = 0;
      let greetingsRewritten = 0;
      let followUpsRemoved = 0;
      let memoriesCleaned = 0;
      let placeholdersFixed = 0;
      let photoBudget = 6; // cap inline generation per repair run
      for (const c of chars) {
        let profile: Record<string, unknown> = {};
        try { profile = JSON.parse(c.profileJson) as Record<string, unknown>; } catch { /* keep empty */ }
        const cleanedMemory = stripMediaPlaceholders(cleanMemorySummary(c.memorySummary));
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
        const deleted = new Set<number>();
        const firstUserIdx = msgs.findIndex((m) => m.role === "user");
        if (firstUserIdx === -1) {
          // Never chatted: every character message here was unsolicited.
          for (const m of msgs) {
            await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
            deleted.add(m.id);
            greetingsRemoved++;
          }
          continue;
        }
        // User already replied: keep the thread, but any character
        // message before the user's first message was a generated
        // unsolicited opener — replace it with a plain stranger hello
        // (it may claim a prior acquaintance in ways regexes miss, and
        // its self-introduced name may not even match the profile).
        const neutral = `你好呀，我是${c.name}，刚加上好友。`;
        let kept = false;
        for (const m of msgs.slice(0, firstUserIdx)) {
          if (!kept) {
            kept = true;
            if (m.text !== neutral) {
              await db.update(schema.messages)
                .set({ text: neutral, isRead: 1 })
                .where(eq(schema.messages.id, m.id));
              m.text = neutral;
              greetingsRewritten++;
            }
          } else {
            await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
            deleted.add(m.id);
            greetingsRemoved++;
          }
        }
        const userIdxs = msgs
          .map((m, i) => (m.role === "user" ? i : -1))
          .filter((i) => i >= 0);
        // Early exchanges: at that point there is no shared history to
        // refer to, so any false-acquaintance carry-on goes. Later,
        // only claims that can never be legitimate （共同群聊/老同学/
        // 自称其他名字…) are removed; 上次 may mean real earlier chat.
        const earlyEnd = userIdxs[2] ?? msgs.length;
        for (let i = firstUserIdx + 1; i < msgs.length; i++) {
          const m = msgs[i];
          if (!m || m.role !== "character" || deleted.has(m.id)) continue;
          const falseClaim = STRONG_FALSE_ACQUAINTANCE.test(m.text)
            || selfNameMismatch(m.text, c.name)
            || (i < earlyEnd && FALSE_ACQUAINTANCE.test(m.text));
          if (falseClaim) {
            if (m.mediaType) {
              const cleaned = m.text.split(/(?<=[。！？；;])/)
                .filter((s) => !STRONG_FALSE_ACQUAINTANCE.test(s) && !selfNameMismatch(s, c.name))
                .join("").trim();
              await db.update(schema.messages).set({ text: cleaned })
                .where(eq(schema.messages.id, m.id));
              m.text = cleaned;
            } else {
              await db.delete(schema.messages).where(eq(schema.messages.id, m.id));
              deleted.add(m.id);
            }
            followUpsRemoved++;
            continue;
          }
          // [xxx的照片] placeholders become the real photo/video.
          if (!m.mediaType) {
            const ph = placeholderScene(m.text);
            if (ph) {
              const caption = stripMediaPlaceholders(m.text);
              if ((ph.kind === "视频" || ph.kind === "动图")) {
                await db.update(schema.messages).set({
                  text: caption, mediaType: "video", mediaDesc: ph.scene,
                  mediaStatus: "pending",
                }).where(eq(schema.messages.id, m.id));
                await startCharacterVideo(ctx, c, m.id, ph.scene, false);
                placeholdersFixed++;
              } else if (photoBudget > 0) {
                photoBudget--;
                try {
                  const media = await ctx.tool.generate_media(
                    `真实感生活照，普通手机随手拍，日常光线，构图自然有生活气息，不要文字不要水印。${ph.kind === "自拍" ? `人物自拍，主角是${c.age}岁${c.gender}性，形象基准（必须严格一致）：${c.appearance}。` : `画面里不要出现${c.name}本人，这是TA拍下的场景，地点氛围符合${c.city}。`}场景：${ph.scene}。这是${c.name}在聊天里随手发给朋友的照片。`,
                    { orientation: ph.kind === "自拍" ? "portrait" : "landscape" });
                  await db.update(schema.messages).set({
                    text: caption, mediaType: "image", mediaUrl: media.url,
                    mediaBlobKey: media.blobKey, mediaDesc: ph.scene,
                    mediaStatus: "ready",
                  }).where(eq(schema.messages.id, m.id));
                  placeholdersFixed++;
                } catch {
                  await db.update(schema.messages).set({ text: caption || "照片没发出去，我等会儿再发你" })
                    .where(eq(schema.messages.id, m.id));
                }
              } else {
                await db.update(schema.messages).set({ text: caption })
                  .where(eq(schema.messages.id, m.id));
              }
            }
          }
        }
      }
      ctx.invalidateQueries();
      return {
        charactersFixed, greetingsRemoved, greetingsRewritten,
        followUpsRemoved, memoriesCleaned, placeholdersFixed,
      };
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
        chatStyleMode: sampleChatStyleMode("", card.occupation, card.age),
      };
    }
    // Cards created before typing styles existed have no mode in their seed.
    if (!seed.chatStyleMode) {
      seed.chatStyleMode = sampleChatStyleMode(seed.personality ?? "", seed.occupation, seed.age);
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

