import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, ne, or } from "drizzle-orm";
import { exportFileContracts } from "@space/privileged";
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
/* ---------------- language profiles （中文水平分档） ----------------
   A friend from a non-Chinese-speaking region does not magically
   speak perfect Chinese. At generation time they are assigned a
   Chinese level tied to their background and occupation, persisted
   in profileJson.language, and every surface obeys it: chat,
   moments, comments and voice all sound like the same person.
   - fluent: natural Chinese, occasional native words/phrases.
   - halting: simple Chinese sentences, small word-order errors,
     falls back to native words or pinyin when stuck, types slower.
   - native_first: mainly their native language, with a short
     Chinese gloss or a tap-to-view translation; voice is native.
   Chinese-speaking regions （台湾/香港/澳门/新加坡/马来西亚华人）
   stay fluent; domestic friends are native and unaffected.
   Internal setting/memory text is always Chinese (the dossier and
   memory stay readable); only what the friend says/posts follows
   the tier. */

type ChineseLevel = "native" | "fluent" | "halting" | "native_first";
type LanguageProfile = {
  native_language: string;
  /** tts --language code for native-language voice lines. */
  native_language_code: string;
  chinese_level: ChineseLevel;
  /** Why their Chinese is at this level (study/work/family…). */
  background: string;
  /** Owner hand-picked the level in create-a-friend. */
  manual?: boolean;
};
const CHINESE_LEVEL_LABEL: Record<ChineseLevel, string> = {
  native: "中文母语",
  fluent: "中文流利",
  halting: "中文磕巴",
  native_first: "主要说母语",
};
const COUNTRY_LANGUAGE: Record<string, [string, string]> = {
  中国: ["中文", "zh"], 中国台湾: ["中文", "zh"],
  中国香港: ["粤语", "zh"], 中国澳门: ["粤语", "zh"],
  新加坡: ["华语", "zh"], 马来西亚: ["华语", "zh"],
  日本: ["日语", "ja"], 韩国: ["韩语", "ko"], 泰国: ["泰语", "th"],
  澳大利亚: ["英语", "en"], 加拿大: ["英语", "en"], 英国: ["英语", "en"],
  美国: ["英语", "en"], 新西兰: ["英语", "en"], 爱尔兰: ["英语", "en"],
  法国: ["法语", "fr"], 德国: ["德语", "de"], 奥地利: ["德语", "de"],
  瑞士: ["德语", "de"], 西班牙: ["西班牙语", "es"],
  墨西哥: ["西班牙语", "es"], 意大利: ["意大利语", "it"],
  葡萄牙: ["葡萄牙语", "pt"], 巴西: ["葡萄牙语", "pt"],
  俄罗斯: ["俄语", "ru"], 荷兰: ["荷兰语", "nl"],
  瑞典: ["瑞典语", "sv"], 挪威: ["挪威语", "no"], 丹麦: ["丹麦语", "da"],
  芬兰: ["芬兰语", "fi"], 波兰: ["波兰语", "pl"], 希腊: ["希腊语", "el"],
  土耳其: ["土耳其语", "tr"], 越南: ["越南语", "vi"],
  印度尼西亚: ["印度尼西亚语", "id"], 菲律宾: ["菲律宾语", "fil"],
  印度: ["印地语", "hi"], 阿拉伯联合酋长国: ["阿拉伯语", "ar"],
  沙特阿拉伯: ["阿拉伯语", "ar"], 埃及: ["阿拉伯语", "ar"],
};
const CHINESE_REGION_COUNTRIES = new Set([
  "中国", "中国台湾", "中国香港", "中国澳门", "新加坡", "马来西亚",
]);
function countryLanguage(country: string): [string, string] {
  return COUNTRY_LANGUAGE[country.trim()] ?? ["英语", "en"];
}
const LANGUAGE_BACKGROUNDS: Record<
  Exclude<ChineseLevel, "native">, string[]
> = {
  fluent: [
    "大学时在中国留学过两年，中文是认真学出来的，日常交流完全没问题",
    "以前在中国工作过几年，中文在那时练得很溜",
    "家里有华人长辈，从小听中文长大，读写都流利",
    "工作长期和中国客户/同事打交道，中文用得比很多外国人地道",
    "大学读的是中文系，还在中国交换过一年，口音里有一点点外国腔",
  ],
  halting: [
    "学过一两年中文，能日常对话，但复杂的话要想一想，偶尔语序会错",
    "去中国旅行过几次，靠自学和中文剧攒了些中文，听力比口语好",
    "工作里偶尔接触中国客人，中文够应付简单交流，词汇量有限",
    "在语言学校上过中文课，考试还行，真人聊天就有点磕巴",
    "有个中国朋友，中文是聊天聊出来的，句子简单、爱用拼音救急",
  ],
  native_first: [
    "只会几句中文问候，平时靠翻译软件和比划跟中国朋友交流",
    "刚开始学中文没多久，还停留在你好、谢谢、多少钱的阶段",
    "没系统学过中文，认识中国朋友后才慢慢蹦单词",
    "中文听得懂一点点，说就完全不行了，打字基本靠翻译",
  ],
};
/** Sample a level for a non-Chinese-region person: occupations that
    plausibly use Chinese (translator, cabin crew, streamer, grad
    student…) skew fluent; local-service jobs skew native-first. */
function sampleChineseLevel(occupation: string, age: number): ChineseLevel {
  const w: Record<Exclude<ChineseLevel, "native">, number> = {
    fluent: 30, halting: 40, native_first: 30,
  };
  if (/翻译|语文老师/.test(occupation)) { w.fluent += 55; w.native_first -= 22; }
  if (/空乘|电商主播|研究生|外贸|导游/.test(occupation)) {
    w.fluent += 22; w.native_first -= 10;
  }
  if (/程序员|产品经理|数据分析|建筑设计|银行|房产|研究员|游戏策划|室内设计/.test(occupation)) {
    w.fluent += 10; w.halting += 6; w.native_first -= 8;
  }
  if (/咖啡师|花店|烘焙|美甲|理发|厨师|快递|外卖|公交|宠物美容|婚礼|调酒/.test(occupation)) {
    w.native_first += 16; w.fluent -= 10;
  }
  if (/摄影|插画|音乐人|自由撰稿|瑜伽|健身/.test(occupation)) w.halting += 10;
  if (age <= 23) w.fluent += 6;
  if (age >= 36) { w.native_first += 10; w.fluent -= 6; }
  const levels = Object.keys(w) as Array<Exclude<ChineseLevel, "native">>;
  let total = 0;
  for (const l of levels) { w[l] = Math.max(3, w[l]); total += w[l]; }
  let roll = Math.random() * total;
  for (const l of levels) { roll -= w[l]; if (roll <= 0) return l; }
  return "halting";
}
function languageCodeByName(name: string): string | null {
  const trimmed = name.trim();
  for (const [lang, code] of Object.values(COUNTRY_LANGUAGE)) {
    if (lang === trimmed) return code;
  }
  return null;
}
function makeLanguageProfile(
  country: string, occupation: string, age: number,
  levelOverride?: ChineseLevel, backgroundOverride?: string,
  nativeLanguageOverride?: string,
): LanguageProfile {
  const [countryNative, countryCode] = countryLanguage(country);
  const nativeLanguage = nativeLanguageOverride?.trim() || countryNative;
  const code = languageCodeByName(nativeLanguage) ?? countryCode;
  if (!levelOverride
    && (country.trim() === "中国" || country.trim() === "中国台湾")) {
    return {
      native_language: nativeLanguage, native_language_code: code,
      chinese_level: "native",
      background: backgroundOverride?.trim() || "中文母语",
    };
  }
  if (levelOverride === "native") {
    return {
      native_language: nativeLanguage, native_language_code: code,
      chinese_level: "native",
      background: backgroundOverride?.trim()
        || (nativeLanguage === "中文" ? "中文母语"
          : `${nativeLanguage}母语，中文也是母语水平`),
      manual: true,
    };
  }
  if (CHINESE_REGION_COUNTRIES.has(country.trim()) && !levelOverride) {
    return {
      native_language: nativeLanguage, native_language_code: "zh",
      chinese_level: "fluent",
      background: backgroundOverride?.trim()
        || (nativeLanguage === "粤语"
          ? "粤语母语，书面中文流利，聊天偶尔夹粤语词和港式说法"
          : "华语家庭长大，中文流利，偶尔夹一点当地说法和英文词"),
    };
  }
  const level = levelOverride ?? sampleChineseLevel(occupation, age);
  return {
    native_language: nativeLanguage, native_language_code: code,
    chinese_level: level,
    background: backgroundOverride?.trim()
      || pick(LANGUAGE_BACKGROUNDS[level as Exclude<ChineseLevel, "native">]),
    ...(levelOverride ? { manual: true } : {}),
  };
}
/** The friend's stored language profile, deriving (not persisting)
    one for friends created before tiers existed. The derivation is
    stable per friend so chat/moments/voice agree even before the
    ensureLanguageProfiles backfill writes it down. */
function languageOf(c: {
  country: string; occupation: string; age: number; id?: number;
  profileJson?: string;
}): LanguageProfile {
  if (c.profileJson) {
    try {
      const profile = JSON.parse(c.profileJson) as Record<string, unknown>;
      const raw = profile.language as Partial<LanguageProfile> | undefined;
      if (raw && typeof raw.native_language === "string"
        && (raw.chinese_level === "native" || raw.chinese_level === "fluent"
          || raw.chinese_level === "halting"
          || raw.chinese_level === "native_first")) {
        const [, code] = countryLanguage(c.country);
        return {
          native_language: raw.native_language,
          native_language_code: typeof raw.native_language_code === "string"
            && raw.native_language_code ? raw.native_language_code : code,
          chinese_level: raw.chinese_level,
          background: typeof raw.background === "string" ? raw.background : "",
          ...(raw.manual === true ? { manual: true } : {}),
        };
      }
    } catch { /* derive below */ }
  }
  // Deterministic legacy derivation: hash the friend id into the
  // same occupation-weighted distribution instead of re-rolling.
  const derived = makeLanguageProfile(c.country, c.occupation, c.age);
  if (derived.chinese_level !== "native"
    && !CHINESE_REGION_COUNTRIES.has(c.country.trim())
    && typeof c.id === "number") {
    const hash = ((c.id * 2654435761) % 1000) / 1000;
    const level: ChineseLevel = /翻译|空乘|研究生|电商主播/.test(c.occupation)
      ? (hash < 0.65 ? "fluent" : "halting")
      : hash < 0.3 ? "fluent" : hash < 0.68 ? "halting" : "native_first";
    derived.chinese_level = level;
    derived.background = LANGUAGE_BACKGROUNDS[
      level as Exclude<ChineseLevel, "native">][
      Math.abs(c.id) % LANGUAGE_BACKGROUNDS[
        level as Exclude<ChineseLevel, "native">].length] as string;
  }
  return derived;
}
/** How this friend actually talks, for every roleplay prompt. */
function languageContext(c: {
  country: string; occupation: string; age: number; id?: number;
  profileJson?: string;
}): string {
  const lang = languageOf(c);
  if (lang.chinese_level === "native") return "";
  const head = `语言设定（长期稳定，聊天、朋友圈、评论、语音都严格遵守，不要突然变流利或变差）：你的母语是${lang.native_language}，中文水平「${CHINESE_LEVEL_LABEL[lang.chinese_level]}」。${lang.background ? `由来：${lang.background}。` : ""}`;
  if (lang.chinese_level === "fluent") {
    return `${head}你用中文和用户自然聊天、发朋友圈、回评论，表达流畅口语化；偶尔自然夹一两个${lang.native_language}词、感叹或口头禅（不要每句都夹，更不要整句切换），偶尔有一点外国腔的用词习惯。用户的中文你完全听得懂。translation_zh 类字段一律填 null。`;
  }
  if (lang.chinese_level === "halting") {
    return `${head}你主要用中文和用户交流，但中文明显磕巴：句子短、简单，偶尔语序小错、量词/助词用错、想不起词时夹一个${lang.native_language}词或打拼音（如「那个…怎么说，pangbian？」），偶尔把一句话拆开慢慢说；不要写复杂长句和成语典故，不要每句都错、错得像小丑——是真实外国人学中文的样子。朋友圈和评论同样是这种简单中文。用户的日常中文你大体听得懂，太复杂的成语、网络黑话你可能没懂，会自然地问「什么意思？」或猜个大概。translation_zh 类字段一律填 null（你说的是中文，不需要翻译）。`;
  }
  return `${head}你主要用${lang.native_language}和用户交流：聊天、朋友圈、评论都以${lang.native_language}为主（自然口语，像你平时跟朋友说话），只会夹几句简单中文（你好、谢谢、哈哈、好可爱这类你会的）；不要突然写出流利的中文长句。用户发的中文你靠翻译软件大体能懂，简单的你直接懂，复杂的可能理解得慢或有点偏差，可以自然表现出来。每条${lang.native_language}内容都要在对应的 translation_zh 字段给出准确自然的简体中文翻译（翻译是给用户点开看的，不要写进正文里，正文保持${lang.native_language}为主；偶尔可以在正文末尾附一句很短的中文，但不要每条都附）。语音也说${lang.native_language}。`;
}
/** Public-facing text (intro/signature/moments) language rule for
    generation prompts, from a seed's language profile. */
function publicTextLanguageRule(lang: LanguageProfile): string {
  if (lang.chinese_level === "native") {
    return "公开文案（签名、简介、标签、动态）用简体中文。";
  }
  if (lang.chinese_level === "fluent") {
    return `公开文案（签名、简介、标签、动态）用流利自然的简体中文，偶尔夹一两个${lang.native_language}词；intro_translation_zh 与 signature_translation_zh、动态的 translation_zh 都填 null。`;
  }
  if (lang.chinese_level === "halting") {
    return `公开文案（签名、简介、动态）用简单磕巴的中文：短句、偶尔语序小错或夹${lang.native_language}词/拼音，像外国人认真写的中文主页；标签用简单中文。intro_translation_zh 与 signature_translation_zh、动态的 translation_zh 都填 null。`;
  }
  return `公开文案以${lang.native_language}为主：签名、简介、标签、动态都用${lang.native_language}自然书写（简介里可以夹一句简单中文），同时 intro_translation_zh、signature_translation_zh、每条动态的 translation_zh 给出准确的简体中文翻译。`;
}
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
/** Language tier shapes delivery timing too: halting Chinese is
    typed slower with longer pauses (thinking of words), and a
    native-first friend pauses to read the translation first. */
function adjustChatStyleForLanguage(
  style: ChatStyle, lang: LanguageProfile,
): ChatStyle {
  if (lang.chinese_level === "halting") {
    return {
      ...style,
      typing_cps: Math.max(1.2, Math.round(style.typing_cps * 0.62 * 10) / 10),
      pause_ms: Math.round(style.pause_ms * 1.7),
      think_ms: Math.round(style.think_ms * 1.8),
    };
  }
  if (lang.chinese_level === "native_first") {
    return {
      ...style,
      pause_ms: Math.round(style.pause_ms * 1.35),
      think_ms: Math.round(style.think_ms * 1.6),
    };
  }
  return style;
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
  // Chinese level for non-Chinese-region friends (native/fluent
  // for domestic and Chinese-region friends). Persisted into the
  // character profile at insert; cards carry it in their skeleton.
  language: LanguageProfile;
};
function makeSeed(foreign: boolean, avoidOccupations: Set<string>, gender?: string): Seed {
  let occupation = pick(OCCUPATIONS);
  for (let i = 0; i < 12 && avoidOccupations.has(occupation); i++) occupation = pick(OCCUPATIONS);
  avoidOccupations.add(occupation);
  const [city, country] = foreign ? pick(FOREIGN_CITIES) : [weightedCity(), "中国"];
  const age = sampleAge();
  const personality = pick(PERSONALITIES);
  return {
    age,
    gender: gender === "男" || gender === "女"
      ? gender : Math.random() < 0.52 ? "女" : "男",
    city, country, occupation,
    personality, rhythm: pick(RHYTHMS),
    postStyle: pick(POST_STYLES), worry: pick(WORRY_THEMES),
    chatStyleMode: sampleChatStyleMode(personality, occupation, age),
    language: makeLanguageProfile(country, occupation, age),
  };
}
function seedText(s: Seed, i: number): string {
  const lang = s.language ?? makeLanguageProfile(s.country, s.occupation, s.age);
  const langText = lang.chinese_level === "native"
    ? "中文母语"
    : `母语${lang.native_language}，中文水平「${CHINESE_LEVEL_LABEL[lang.chinese_level]}」（${lang.background}）`;
  return `种子${i}：${s.gender}，${s.age}岁，住在${s.country}${s.city}，职业方向「${s.occupation}」，性格「${s.personality}」，作息「${s.rhythm}」，发动态风格「${s.postStyle}」，近期烦恼主题「${s.worry}」，聊天打字风格「${CHAT_STYLE_LABEL[s.chatStyleMode] ?? CHAT_STYLE_LABEL.balanced}」，语言「${langText}」。${publicTextLanguageRule(lang)}`;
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
/** Drop memory sentences that claim a pre-existing relationship with
    the user. Only claims that can never be legitimate are removed —
    "上次聊到…" is real memory once they have actually chatted, and
    must survive (the old broad regex ate genuine memories). */
function cleanMemorySummary(summary: string): string {
  if (!summary || !STRONG_FALSE_ACQUAINTANCE.test(summary)) return summary;
  return summary
    .split(/(?<=[。；;])/)
    .filter((sentence) => !STRONG_FALSE_ACQUAINTANCE.test(sentence))
    .join("")
    .trim();
}

/* ---------------- photo realism: phone snapshots, not photography ----
   Every generated photo in the social surface (avatar / card lifestyle
   photo / moment photo / chat photo) is an ordinary person's phone
   snapshot by default — the owner found the old prompts ("真实感生活照，
   普通手机随手拍") still came out as camera photography: shallow depth
   of field, styled light, retouched skin, composed like an ad. So the
   style block now spells out the phone-snapshot traits AND the banned
   photography traits, and each photo samples 1-2 concrete imperfections
   from separate categories, so no two photos share the same flaw set.
   The imperfections act ONLY on capture/quality — casual slightly-off
   framing, mild noise/compression, imperfect exposure and white
   balance, slight motion blur, ordinary phone-lens rendering. The
   person and the environment themselves stay good-looking, clean and
   tidy (clean-environment clause in every style block): realism must never be
   bought by making the room/desk/background dirty or cluttered — the
   owner rejected exactly that （脏乱差）. That clean-environment rule is
   only the floor, not one style for everybody: how a photo is shot
   follows the person (photoTierOf below, from personality / post
   style / occupation / tags). Refined photo-lovers （精致修图型/爱晒图/
   形象相关职业） may beauty-filter and retouch （美颜磨皮、肤色均匀明亮、
   色调干净通透）, frame and light deliberately, sample only 0-1 mild
   flaw, and land 手机精拍 far more often; ordinary people get the
   straight-out-of-phone snapshot with 1-2 flaws; easygoing people
   （佛系随和/不讲究） shoot even more casually with 2 flaws and looser
   framing/exposure. Occasions people really do shoot carefully
   （探店打卡/旅行/生日/穿搭…） push every tier toward 精拍， and
   late-night / low-light scenes may carry visibly more noise. The
   floor never moves for anyone: clean tidy environment, no 脏乱差，
   no camera-photography look.
   Avatars are the other exception (avatarPromptFor below): an avatar
   is the best photo a person picks for themselves, so it is polished
   and flaw-free by default, casual only for casual personalities.
   The four-panel character sheet stays studio by design (archive only).
   Already-generated photos are untouched; this governs new generation. */
/** The environment itself is always clean and pleasant — the realism
    flaws live in the capture/quality only, never in a dirty room. */
const CLEAN_ENV_CLAUSE =
  "人物与环境本身好看整洁：房间、桌面和背景干净整洁有序，物品摆放正常，光线舒适自然；严禁把环境生成得脏乱差——不要杂物堆积、不要污渍、不要破旧凌乱、不要没收拾的角落。只是照片画质是普通手机随手拍，不像精修大片。";
const PHONE_SNAPSHOT_CORE =
  "普通人用手机随手拍的日常照片，手机直出、没有精修：深景深，前景背景都基本清晰；光线是现场真实光，整体明亮自然；皮肤保留真实质感，不磨皮成塑料感；人物表情动作自然，不摆姿势；色彩是手机自动曝光的直出色。环境干净整洁、物品摆放有序、空间明亮舒适，像普通人收拾得体的日常生活；真实感只来自画质和拍摄方式，不来自环境脏乱。严禁：不要脏乱差的环境、不要杂物堆积、不要污渍破旧、不要没收拾的角落；也不要相机摄影感（大光圈虚化光斑、电影级打光、广告式构图、写真摆姿、影棚光、滤镜奶油肌）。不要水印，不要字幕式文字。";
/** Refined tier daily core: this person habitually beauty-filters and
    retouches before posting — allowed, even expected — but it stays a
    phone photo in a clean tidy setting, never a camera shoot. */
const REFINED_DAILY_CORE =
  "这位朋友平时就爱晒图、讲究形象，这张是TA用手机拍完认真修过才发的日常照片：带美颜磨皮（轻微磨皮、肤色均匀明亮、色调干净通透，像手机美颜加修图软件处理过），构图和光线是特意找过的，人物姿态表情状态好；但仍然是手机拍的：深景深、背景细节还在，边缘带一点手机广角畸变。环境干净整洁、物品摆放有序、空间明亮舒适；真实感只来自手机拍摄方式，不来自环境脏乱。严禁：不要脏乱差的环境、不要杂物堆积、不要污渍破旧、不要没收拾的角落；也不要相机摄影感（大光圈虚化光斑、电影级打光、广告式构图、写真摆姿、影棚光、过度磨皮成塑料娃娃脸）。不要水印，不要字幕式文字。";
/** Casual tier daily core: even more offhand framing/exposure than the
    ordinary snapshot — but offhand describes the shooting only, the
    environment stays clean and tidy. */
const CASUAL_DAILY_CORE =
  "这位朋友佛系随和、不讲究形象，这张是TA随手举起手机就拍的日常照片，手机直出、没有精修也不美颜：构图和曝光都更随意（主体位置、水平线、明暗都不刻意），深景深，前景背景都基本清晰；光线是现场真实光；皮肤保留真实质感；人物表情动作自然，不摆姿势；色彩是手机自动曝光的直出色。但随手只指拍摄方式：环境依然干净整洁、物品摆放有序、空间明亮舒适，像普通人收拾得体的日常生活，严禁把环境生成得脏乱差——不要杂物堆积、不要污渍破旧、不要没收拾的角落；也不要相机摄影感（大光圈虚化光斑、电影级打光、广告式构图、写真摆姿、影棚光、滤镜奶油肌）。不要水印，不要字幕式文字。";
// Capture/quality flaws only — framing, exposure/color, texture.
// Deliberately NO background/environment category: a messy room is not
// realism, it is just a messy room (owner-rejected).
const PHONE_SNAPSHOT_FLAWS: string[][] = [
  // framing
  ["画面略倾斜，水平线不完全正", "主体偏向一侧，不在画面正中",
   "取景随意，边缘裁掉一点", "机位偏高或偏低，像随手举起手机就拍"],
  // exposure / color
  ["亮部微微过曝", "略欠曝，暗部发灰",
   "白平衡略偏暖", "带一点闪光灯直打的痕迹"],
  // texture
  ["轻微噪点和手机压缩涂抹感", "轻微手抖，边缘微糊",
   "对焦稍偏，主体不是画面里最锐利的一层"],
];
function sampleSnapshotFlaws(n: number): string {
  const cats = [...PHONE_SNAPSHOT_FLAWS].sort(() => Math.random() - 0.5);
  return cats.slice(0, n)
    .map((cat) => cat[Math.floor(Math.random() * cat.length)] ?? "")
    .filter(Boolean).join("；");
}
/** The gentlest capture flaws, for refined-tier and 精拍 photos: at
    most one, and half the time none at all. */
const POLISHED_FLAWS = [
  "亮部微微过曝", "白平衡略偏暖", "主体略偏向一侧",
  "带一点极轻微的手机噪点和压缩感", "边缘带一点手机广角畸变",
];
function samplePolishedFlaw(): string {
  return Math.random() < 0.5 ? "" : pick(POLISHED_FLAWS);
}
/** How this person habitually shoots, scored from the same signals the
    avatar standard uses (personality / post style / occupation, plus
    tags and the detailed personality text for hand-made friends).
    Refined: 精致修图型/爱晒图/形象相关职业. Casual: 佛系随和/不讲究.
    Everyone else is the ordinary straight-out-of-phone default. */
type PhotoTier = "refined" | "ordinary" | "casual";
function photoTierOf(hint: string): PhotoTier {
  let refined = 0;
  let casual = 0;
  if (/低频精致|认真修图|精致修图|每条都认真/.test(hint)) refined += 3;
  if (/爱晒图/.test(hint)) refined += 2;
  if (/美妆|主播|空乘|美甲|摄影|婚礼|瑜伽|健身教练|理发|模特|演员|主持|博主|穿搭|形象顾问|礼仪|舞蹈老师/.test(hint)) refined += 2;
  if (/精致|讲究形象|注重形象|爱美|颜值|美颜|修图/.test(hint)
    && !/不讲究|不注重形象|不在乎形象/.test(hint)) refined += 2;
  if (/好胜要强|浪漫文艺/.test(hint)) refined += 1;
  if (/佛系|随和/.test(hint)) casual += 3;
  if (/不讲究|大大咧咧|没心没肺|糙汉|粗糙|不修边幅/.test(hint)) casual += 2;
  if (/高频/.test(hint)) casual += 1;
  if (/想到什么发什么|日常碎片/.test(hint)) casual += 1;
  if (/幽默自嘲|搞怪|沙雕/.test(hint)) casual += 1;
  if (refined >= 2 && refined > casual) return "refined";
  if (casual >= 2 && casual > refined) return "casual";
  return "ordinary";
}
function characterPhotoTier(c: CharacterRow | undefined): PhotoTier {
  if (!c) return "ordinary";
  const seed = seedOf(c);
  let detail = "";
  try {
    detail = String(
      (JSON.parse(c.profileJson) as Record<string, unknown>).personality_detail ?? "");
  } catch { /* seed + occupation still decide */ }
  return photoTierOf(
    `${String(seed.personality ?? "")} ${String(seed.postStyle ?? "")} ${c.occupation} ${c.tagsJson} ${detail}`);
}
/** Late-night / low-light scenes may carry visibly more noise — the
    one place heavier grain is realism, for every tier. */
const NIGHT_SCENE_HINT =
  /深夜|夜里|夜晚|凌晨|暗光|昏暗|酒吧|夜市|路灯下|夜景/;
function nightClause(sceneText: string): string {
  return NIGHT_SCENE_HINT.test(sceneText)
    ? "这是夜里/暗光场景：噪点可以明显一点，暗部带手机夜拍的涂抹感和轻微色偏，灯光处微微过曝；但环境依然干净整洁，不要脏乱。"
    : "";
}
type PhotoKind = "selfie" | "mirror" | "other" | "scene" | "portrait";
function photoKindOf(scene: string, includesSelf: boolean): PhotoKind {
  if (/对镜|镜子|镜面/.test(scene)) return "mirror";
  if (/自拍|前置/.test(scene)) return "selfie";
  return includesSelf ? "other" : "scene";
}
const PHOTO_KIND_EXTRA: Record<PhotoKind, string> = {
  selfie: "这是前置摄像头手持自拍：手臂朝镜头方向伸着，广角畸变让靠近镜头的手或膝盖显得偏大，脸在画面里的位置随意，视线落在屏幕里的自己或镜头上；普通手机前置镜头的画质，带一点轻微噪点。",
  mirror: "这是对着镜子用手机拍的：手机本身在画面里，镜面干净、带一点自然反光，背景是门、衣柜、洗手台这类整洁的日常角落，人物侧身站着、视线看镜中的手机屏幕。",
  other: "这是同行的人或朋友随手抓拍的：拍摄者站位随意，人物表情动作自然生动，是进行中的瞬间（说话、走路、回头、笑到一半、手里还拿着东西），不是对着镜头摆好的姿势，但状态好看。",
  scene: "这是随手记录生活拍的画面：角度随意（俯拍桌面、隔着玻璃、站在路边举起手机），不特意摆盘布景，但桌面和环境本身干净整洁、物品摆放正常。",
  portrait: "半身或大半身取景，像从一张日常照片里裁出来当头像或主页照的，不是证件照也不是写真。",
};
/** The everyday style block, tiered by who is shooting: refined
    people beauty-filter/retouch with 0-1 mild flaw, ordinary people
    straight-out-of-phone with 1-2 flaws, casual people even more
    offhand with 2 flaws. Portrait (card lifestyle photo) randomly is
    a selfie or a friend's snapshot, like real profile photos. The
    avatar's casual branch calls this with the ordinary default, so
    the avatar standard is unchanged. */
function dailyPhotoStyle(
  kind: PhotoKind, tier: PhotoTier = "ordinary", sceneText = "",
): string {
  const resolved: PhotoKind = kind === "portrait"
    ? (Math.random() < 0.45 ? "selfie" : "other") : kind;
  const core = tier === "refined" ? REFINED_DAILY_CORE
    : tier === "casual" ? CASUAL_DAILY_CORE : PHONE_SNAPSHOT_CORE;
  const flaws = tier === "refined" ? samplePolishedFlaw()
    : sampleSnapshotFlaws(tier === "casual" ? 2 : Math.random() < 0.5 ? 1 : 2);
  return `${core}${PHOTO_KIND_EXTRA[resolved]}${kind === "portrait" ? PHOTO_KIND_EXTRA.portrait : ""}${nightClause(sceneText)}${flaws ? `这张照片画质层面的不完美之处（只作用于拍摄与画质，人物与环境保持干净整洁好看）：${flaws}。` : ""}`;
}
/** 手机精拍： framed and lit on purpose, but still unmistakably a
    phone photo, never a camera shoot. Retouch strength and flaw
    count still follow the person: refined get obvious beauty-filter
    retouch with 0-1 mild flaw, ordinary a light retouch with 0-1,
    casual people (dragged into a careful occasion) barely retouch
    and keep one snapshot flaw. */
function polishedPhotoStyle(
  kind: PhotoKind, tier: PhotoTier = "ordinary", sceneText = "",
): string {
  const extra = kind === "selfie" || kind === "mirror" ? PHOTO_KIND_EXTRA[kind] : "";
  const retouch = tier === "refined"
    ? "带明显的美颜修图感（认真修过：轻微磨皮、肤色均匀明亮、色调干净通透，像精修过的手机照片，但不过度磨皮成塑料娃娃脸）"
    : tier === "casual"
      ? "只带一点手机自动美颜的轻微修图感，皮肤保留真实质感"
      : "像手机人像模式加轻微修图（肤色更均匀明亮、色调干净，皮肤保留真实质感不过度磨皮）";
  const flaws = tier === "casual" ? sampleSnapshotFlaws(1) : samplePolishedFlaw();
  return `用手机认真拍的精拍照片：构图和光线是特意找过的（窗边顺光、傍晚的自然光、干净整洁的背景），人物姿态表情是摆拍过的、状态好，色彩明亮通透，${retouch}；但仍然是手机拍的：深景深、背景细节还在，边缘带一点手机广角畸变。${CLEAN_ENV_CLAUSE}不要相机大光圈虚化光斑、不要电影级打光、不要广告大片感、不要影棚写真。不要水印，不要字幕式文字。${nightClause(sceneText)}${flaws ? `这张照片画质层面的不完美之处（只作用于拍摄与画质，人物与环境保持干净整洁好看）：${flaws}。` : ""}${extra}`;
}
/* Avatars follow their own standard: an avatar is the one photo a
   person picks as their best — good light, straight framing, best
   expression/state, a light retouch feel, still recognizably a real
   phone photo, and NO sampled snapshot flaws （构图歪/曝光坏/噪点…).
   Personality decides the exceptions: casual, easygoing people
   （佛系随和/不讲究/幽默搞怪/潜水不晒图） may just use a snapshot, a
   funny selfie, or even a scenery/pet photo; refined people
   （精致修图型/爱晒图/形象相关职业） get a more deliberately retouched
   selfie. Card lifestyle photos and moments keep the daily standard
   above — only the avatar itself is the picked-best photo. Existing
   avatars are untouched; this governs new generation (backfill,
   accepted-card friends, create/edit draft regeneration). */
const AVATAR_CASUAL_HINT =
  /佛系|随和|都行|不讲究|随意|大大咧咧|没心没肺|糙汉|粗糙|幽默自嘲|接梗|搞怪|沙雕|潜水|想到什么发什么|高频短动态/;
const AVATAR_REFINED_HINT =
  /精致|认真修图|爱晒图|好胜要强|浪漫文艺|感性细腻|美妆|主播|空乘|美甲|摄影|婚礼|瑜伽/;
/** Full generation prompt for an avatar. `hint` is the personality /
    post-style / occupation text the casual-vs-refined call is made
    from; `who`/`lock` carry identity (unused by scenery/pet avatars). */
function avatarPromptFor(hint: string, who: string, lock: string, city: string): string {
  if (AVATAR_CASUAL_HINT.test(hint) && Math.random() < 0.5) {
    const roll = Math.random();
    if (roll < 0.2) {
      // Scenery / pet avatar: no person at all, picked on a whim.
      const subject = Math.random() < 0.5
        ? pick(["傍晚的晚霞和云", "海边或湖边的风景", "山间或公园的绿意", "城市夜景的灯光", "一杯咖啡和窗外的街景"])
        : pick(["一只猫的近照，表情生动", "一只狗的近照，吐着舌头", "自家宠物趴在沙发上的样子"]);
      return `普通人用手机随手拍的照片，被本人随手选作社交头像：画面主体是${subject}，不出现人物本人。手机直出、没有精修，构图随意略偏、光线是现场真实光，带一点轻微噪点和手机压缩感；画面本身干净好看、环境整洁有序，不要杂乱破旧。深景深，不要相机摄影感、不要大光圈虚化光斑、不要广告式构图。主体在画面中央附近，适合裁成方形头像。不要水印，不要文字。`;
    }
    if (roll < 0.45) {
      return `${dailyPhotoStyle("selfie")}这是TA随手选作社交头像的一张搞怪自拍：主角是${who}。${lock}表情夸张好玩（扮鬼脸、wink、比耶贴脸、笑到眼睛眯起来之类），一看就是性格随意、不讲究形象的人会用的头像；脸要清楚、占画面主体，适合裁成方形头像。场景在${city}的日常生活中。`;
    }
    return `${dailyPhotoStyle("portrait")}这是TA随手选作社交头像的生活照：主角是${who}。${lock}没特意挑图、没修图，就是相册里随手一张，性格随意的人会用的头像。场景是TA在${city}的日常生活中，神态自然放松，脸清楚、适合裁成方形头像。`;
  }
  const refined = AVATAR_REFINED_HINT.test(hint);
  const shot = refined
    ? pick([
      "前置摄像头自拍，角度是特意找好的：手机略高于视线、脸微微侧向光线好的方向",
      "对着镜子拍的自拍，手机在画面一侧，姿态和穿搭都整理过",
      "朋友帮忙拍的，站位和角度都找好了，像认真拍的一张",
    ])
    : pick([
      "前置摄像头自拍，角度找得好，脸在画面里位置正、大小合适",
      "朋友帮忙拍的，拍得好看的一张，人物状态正好",
      "对着镜子拍的自拍，姿态自然、穿搭整理过",
    ]);
  const retouch = refined
    ? "带明显的轻微修图感（认真修过：肤色均匀明亮、轻微磨皮、色调干净通透，像精修过的自拍）"
    : "带轻微修图感（轻微修过：肤色更均匀明亮、色调干净，像手机自带美颜加轻微修图）";
  return `社交头像照片：这是本人从相册里挑出来的最好看的一张，特意选作头像。${shot}。手机拍的，${retouch}，但仍然是真实手机照片：深景深、背景细节还在，皮肤保留真实质感、不过度磨皮成塑料感，边缘带一点手机广角畸变。光线好（窗边顺光、傍晚自然光或室内明亮柔光），脸部受光均匀、眼睛有神；构图正，头肩到半身取景，脸清楚、占画面主体，适合裁成方形头像；表情和状态是TA最好看的样子，自然好看地笑或眼神明亮，发型和穿搭都整理过。背景是相对干净真实的生活场景（${city}的街道、咖啡馆窗边、家里好看的角落之类），不杂乱、没有抢镜的路人和杂物。主角是${who}。${lock}严禁明显缺陷：不要构图歪斜、不要曝光不足或过曝、不要噪点和模糊、不要白平衡偏黄、不要表情僵硬崩坏、不要背景杂乱；也不要相机摄影感：不要大光圈浅景深虚化光斑、不要电影级打光、不要影棚写真、不要广告大片构图。不要水印，不要文字。`;
}
/** Occasions people genuinely shoot carefully （探店/旅行/生日/穿搭…):
    they push every tier toward 精拍. On an ordinary day only refined
    people shoot carefully with any regularity; casual people almost
    never do, occasion or not. Chat photos run more casual than
    moments (a refined friend's chat selfie is still usually just
    beauty-filtered daily style); a card lifestyle photo is picked
    to be seen, so refined cards are polished about half the time. */
const POLISHED_MOMENT_HINT =
  /探店|打卡|旅行|旅游|出游|生日|穿搭|约拍|写真|毕业|婚礼|演出|音乐节|看展|展览|海边|雪山|日落|晚霞|夜景|新衣服|新发型|化妆|美甲|健身房|咖啡馆|下午茶|露营|滑雪|演唱会/;
type PhotoSurface = "moment" | "chat" | "card";
function polishedChance(
  tier: PhotoTier, occasion: boolean, surface: PhotoSurface,
): number {
  const table: Record<PhotoSurface, Record<PhotoTier, [number, number]>> = {
    // [ordinary day, careful occasion]
    moment: { refined: [0.38, 0.9], ordinary: [0.03, 0.55], casual: [0.01, 0.3] },
    chat: { refined: [0.22, 0.6], ordinary: [0.03, 0.35], casual: [0.01, 0.15] },
    card: { refined: [0.55, 0.75], ordinary: [0.1, 0.45], casual: [0.03, 0.2] },
  };
  return table[surface][tier][occasion ? 1 : 0];
}
/** The one entry every social-surface photo style goes through:
    person tier × occasion × surface decides 精拍 vs 日常， and the
    tier decides retouch strength and flaw count either way. */
function photoStyleFor(
  kind: PhotoKind, tier: PhotoTier, sceneText: string, surface: PhotoSurface,
): string {
  const occasion = POLISHED_MOMENT_HINT.test(sceneText);
  return Math.random() < polishedChance(tier, occasion, surface)
    ? polishedPhotoStyle(kind, tier, sceneText)
    : dailyPhotoStyle(kind, tier, sceneText);
}
/** Full generation prompt for a moment photo (identity lock included). */
function momentPhotoPrompt(
  m: typeof schema.moments.$inferSelect, owner: CharacterRow | undefined,
): string {
  const scene = m.photoPrompt ?? "";
  const kind = photoKindOf(scene, /本人|自拍|对镜|镜子/.test(scene));
  const style = photoStyleFor(
    kind, characterPhotoTier(owner), `${m.text} ${scene}`, "moment");
  return `${style}朋友圈配图。场景：${scene}。${owner ? `如果画面中出现人物本人，必须是${owner.age}岁${owner.gender}性，${appearanceLock(owner)}` : ""}地点氛围符合${owner?.city ?? ""}。`;
}
/** Upstream rule for the model writing photo_scene text, so scenes are
    conceived as snapshots (who shot it, real light, clean tidy setting)
    instead of photography briefs the style block then has to fight.
    Realism lives in capture/quality only — never a dirty environment. */
const MOMENT_PHOTO_SCENE_RULE =
  "photo_scene 写清谁拍的（自拍/对镜/朋友随手抓拍/自己拍眼前的食物、风景、桌面）、在哪、现场什么光；环境是干净整洁的日常空间、物品摆放有序、空间明亮舒适，不写杂物、没收拾的角落这类脏乱细节，真实感只来自画质和拍摄方式，不来自环境脏乱。拍法按这个人平时的习惯动态调整，不要所有人一个样：精致修图型/爱晒图/形象相关职业的人可以写美颜修图、构图光线讲究的手机精拍（这类人精拍明显更多）；普通人是手机直出的日常随手拍（构图随意略偏、轻微噪点和手机压缩感、曝光和白平衡不完美）；佛系随和/不讲究的人更随手、构图曝光更随意。探店打卡、旅行、生日、穿搭展示这类本就会认真拍的场合，各类人都更容易认真拍；深夜暗光场景可以写噪点明显一点。底线不变：环境干净整洁、不脏乱差，不要写成相机摄影作品或写真大片。";

const PERSONA_RULES = `你正在为「慢慢来」创造真实感极强的虚构人物。要求：
- 人物必须像真实存在的普通人：有具体的生活细节、琐事、烦恼、小确幸，说话有口语感，不说套话，不像AI助手。
- 人物与用户此前互不相识，是刚加上好友的陌生人：设定、简介、动态里都不要提用户，不要编造与用户的旧交情、共同朋友或共同经历。
- 性格、偏好、饮食、出行、方言口头禅、认知必须与住址城市和年龄阅历自洽（比如沿海与内陆、北方与南方的生活细节不同；住在国外的华人有当地生活痕迹）。
- 姓名自然真实，国内人物用常见中文姓名（可带昵称感），国外/港澳台人物姓名与当地习惯匹配。
- appearance 要写成可复用的形象基准：脸型五官、发型发色、身高体型、标志性细节（痣/酒窝/眼镜等）、常穿风格，足够具体，保证每次生成的照片都是同一个人。
- 动态文案像真人发朋友圈：有长有短，有时只有一句话甚至几个字，不要每条都工整抒情；时间与内容匹配。
- 动态配图是手机日常照，不是摄影作品：${MOMENT_PHOTO_SCENE_RULE}
- 内部设定字段（background、personality_detail、habits、likes、dislikes、speaking_style、current_state、recent_plan、voice_description、appearance）一律用简体中文写，方便存档；speaking_style 里要写清TA的语言习惯（母语、中文水平、夹词/磕巴/翻译感）。公开文案（signature、intro、tags、moments、catchphrase）按种子给的语言设定写：中文流利者用自然中文偶尔夹母语词，中文磕巴者用简单短句中文（偶尔语序小错、夹母语词或拼音），主要说母语者以母语为主并给出对应 translation_zh 中文翻译。background 里要自然交代中文水平的由来（留学/工作/家庭/自学等，与种子语言设定一致，不要自相矛盾）。`;

const momentGen = z.object({
  text: z.string(),
  // Chinese translation when text is mainly native language.
  translation_zh: z.string().nullable(),
  hours_ago: z.number(),
  location: z.string(),
  photo_scene: z.string().nullable(),
  like_count: z.number(),
});
const profileGen = z.object({
  seed_index: z.number(),
  name: z.string(),
  signature: z.string(),
  signature_translation_zh: z.string().nullable(),
  intro: z.string(),
  intro_translation_zh: z.string().nullable(),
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
  // First impression of the user as a brand-new friend: how warm this
  // person is toward a stranger who just added them (0-10), judged
  // from their personality — guarded/slow-to-warm people start low,
  // warm/outgoing people start higher. Not prior acquaintance.
  initial_affection: z.number(),
  first_impression: z.string(),
  // Their speaking voice, matched to image/personality/age; mapped
  // once to a fixed catalog voice + speed and kept forever.
  voice_description: z.string(),
  // Specific, person-level account of their language background,
  // consistent with the seed's level (internal, Chinese).
  language_background: z.string(),
  moments: z.array(momentGen),
});
type ProfileGen = z.infer<typeof profileGen>;

async function generateProfiles(ctx: Ctx, seeds: Seed[], momentCount: string): Promise<ProfileGen[]> {
  const prompt = `根据下面 ${seeds.length} 个种子，逐个创造完整人物。人物之间必须明显不同，不要互相提及。
${seeds.map(seedText).join("\n")}

每个人物输出：seed_index（对应种子编号）、name、signature（一句个性签名，按种子语言设定写）、signature_translation_zh（签名主要是母语时给简体中文翻译，否则 null）、intro（公开简介，2-3句，像社交主页自我介绍，不要提用户，按种子语言设定写）、intro_translation_zh（简介主要是母语时给简体中文翻译，否则 null）、tags（3-5个兴趣标签，按种子语言设定写）、appearance（形象基准）、background（成长与经历背景，含为什么住在这个城市、中文水平的由来，不要涉及用户）、personality_detail、habits（日常习惯与作息细节）、likes、dislikes、speaking_style（聊天说话风格）、chat_style_description（打字习惯画像：严格按种子给的聊天打字风格写，细化到单条长度、连发倾向、标点习惯、语气词、爱不爱用表情/语音式短句、打字快慢，与性格年龄职业一致；不同人物之间必须明显不同）、catchphrase（口头禅）、current_state（最近在忙什么、情绪如何，含烦恼细节）、recent_plan（近期计划）、initial_affection（刚加上好友时对用户这个陌生人的第一印象好感，0-10：按性格判断——外向热情、温柔好相处的人偏高（6-9），内向慢热、戒备心强、最近烦心事多的人偏低（1-4），普通人4-6；人物之间要有差异，不要都填5）、first_impression（一句话写这个第一印象的由来，如「觉得对方打招呼挺有礼貌，印象不错」或「对陌生人一向慢热，先观察看看」，不要编造加好友之前的交情）、voice_description（一句话描述TA说话的声音：音高、音色质感、语速、语气倾向，必须与性别年龄、形象、性格匹配，如「清脆明快的年轻女声，语速偏快，笑起来很亮」或「低沉带一点沙哑的男声，说话不紧不慢」；人物之间要有差异）、language_background（一两句具体的语言背景：母语是什么、中文怎么学到现在这个水平、平时跟中国朋友怎么交流，必须与种子语言设定一致；中文母语者填「中文母语」）、moments（${momentCount}条过去几天的朋友圈动态，按种子语言设定写文案，translation_zh 在文案主要是母语时给简体中文翻译、否则 null，hours_ago 为距今小时数、彼此错开，photo_scene 为配图场景描述（${MOMENT_PHOTO_SCENE_RULE}）、纯文字动态填 null，like_count 为已有好友点赞数 0-18）。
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
  translationZh?: string | null;
}) {
  const text = stripMediaPlaceholders(args.text);
  if (!text) return null;
  const db = ctx.db<typeof schema>();
  const translationZh = args.translationZh?.trim()
    && args.translationZh.trim() !== text
    ? stripMediaPlaceholders(args.translationZh).slice(0, 1000) : null;
  const [row] = await db.insert(schema.moments).values({
    characterId: args.characterId, text, location: args.location.trim(),
    translationZh,
    photoPrompt: args.photoScene?.trim() ? args.photoScene.trim() : null,
    likeCount: Math.max(0, Math.min(30, Math.round(args.likeCount))),
    source: args.source, isRead: args.isRead === false ? 0 : 1,
    createdAt: args.createdAt,
  }).returning();
  return row ?? null;
}

async function insertCharacter(ctx: Ctx, seed: Seed, p: ProfileGen, avatarUrl: string | null, avatarBlobKey: string | null) {
  const db = ctx.db<typeof schema>();
  // First-impression affection: model-judged from personality, then
  // jittered so two similar people still start differently, clamped
  // into the stranger band (never exactly 0 — nobody blocks a person
  // they just accepted, and never already-acquainted).
  const initialAffection = clampAffection(Math.max(0.5, Math.min(9.9,
    (Number.isFinite(p.initial_affection) ? p.initial_affection : 5)
    + (Math.random() - 0.5) * 3)));
  const firstImpression = p.first_impression?.trim()
    || "刚加上好友，对这个陌生人还在观察";
  const [row] = await db.insert(schema.characters).values({
    name: p.name, age: seed.age, gender: seed.gender, city: seed.city, country: seed.country,
    occupation: seed.occupation, intro: p.intro, signature: p.signature,
    tagsJson: JSON.stringify(p.tags.slice(0, 5)),
    avatarUrl, avatarBlobKey, appearance: p.appearance,
    profileJson: JSON.stringify({
      seed, background: p.background, personality_detail: p.personality_detail, habits: p.habits, likes: p.likes, dislikes: p.dislikes, speaking_style: p.speaking_style, chat_style: adjustChatStyleForLanguage(makeChatStyle(seed.chatStyleMode ?? sampleChatStyleMode(seed.personality, seed.occupation, seed.age), p.chat_style_description?.trim() || pick(CHAT_STYLE_FALLBACK[seed.chatStyleMode ?? "balanced"])), seed.language ?? makeLanguageProfile(seed.country, seed.occupation, seed.age)), catchphrase: p.catchphrase, relationship_to_user: STRANGER_RELATIONSHIP,
      affection: { value: initialAffection, relationship: "stranger" as Relationship, blocked: false, updated_at: new Date().toISOString() },
      affection_history: [{
        at: new Date().toISOString(), delta: initialAffection,
        value: initialAffection, reason: `第一印象：${firstImpression}`,
      }],
      voice_description: p.voice_description?.trim() ?? "",
      language: {
        ...(seed.language
          ?? makeLanguageProfile(seed.country, seed.occupation, seed.age)),
        background: p.language_background?.trim()
          || seed.language?.background || "",
      } satisfies LanguageProfile,
      intro_translation_zh: p.intro_translation_zh?.trim() || null,
      signature_translation_zh: p.signature_translation_zh?.trim() || null,
    }),
    memorySummary: "",
    stateJson: JSON.stringify({ current_state: p.current_state, recent_plan: p.recent_plan }),
    affection: initialAffection,
    relationship: "stranger",
  }).returning();
  if (!row) throw new Error("insert character failed");
  const now = Date.now();
  let photoBudget = 2;
  for (const m of p.moments.slice(0, 4)) {
    const wantPhoto = m.photo_scene && photoBudget > 0;
    if (wantPhoto) photoBudget--;
    await insertMomentRow(ctx, {
      characterId: row.id, text: m.text, location: m.location,
      translationZh: m.translation_zh,
      photoScene: wantPhoto ? m.photo_scene : null,
      likeCount: m.like_count,
      createdAt: new Date(now - Math.max(0.2, m.hours_ago) * 3600_000),
      source: "initial",
    });
  }
  // Fix their voice at birth, avoiding every existing friend's
  // voice, so it is stable from the first voice message on.
  await ensureVoiceProfile(ctx, row);
  // No unsolicited opening message: a new friend is a stranger, so the
  // conversation starts empty until the user (or, if enabled in settings,
  // a restrained proactive message much later) speaks first.
  return row;
}

/* ---------------- settings / cleanup ---------------- */

// A bootstrap claim (bootstrapped = 2) older than this is treated as
// crashed and may be reclaimed. Generation is one inference call
// (240s timeout) plus a few inserts, so 10 minutes is well clear.
const BOOTSTRAP_CLAIM_STALE_MS = 600_000;

/** New-friend batch size, clamped to the owner's 1-30 range. */
function friendBatchSizeOf(s: { friendBatchSize: number }): number {
  if (!Number.isFinite(s.friendBatchSize)) return 10;
  return Math.max(1, Math.min(30, Math.round(s.friendBatchSize)));
}

async function getSettings(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).where(eq(schema.settings.id, 1));
  if (rows[0]) return rows[0];
  // First-open defaults (existing saved settings are never touched):
  // foreign friends on, recommend gender unlimited, proactive 正常，
  // manual affection/relationship off, character archive shown,
  // new-friend batch 10 cards.
  // onConflictDoNothing: concurrent first opens race to insert the
  // singleton row; the loser re-reads the winner's row instead of
  // failing the whole request.
  const [row] = await db.insert(schema.settings).values({
    id: 1, foreignFriends: 1, proactive: 2, recommendGender: "",
    manualAffection: 0, showArchive: 1, friendBatchSize: 10,
  }).onConflictDoNothing().returning();
  if (row) return row;
  const [existing] = await db.select().from(schema.settings)
    .where(eq(schema.settings.id, 1));
  return existing as typeof schema.settings.$inferSelect;
}

async function resolveAndCleanup(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const pending = await db.select().from(schema.applications).where(eq(schema.applications.status, "pending"));
  for (const app of pending) {
    if (app.resolveAt.getTime() > now.getTime()) continue;
    if (app.kind === "readd") {
      // A re-add request to a friend who blocked the user: the
      // message always reached them; their decision (made when the
      // request arrived, revealed after a natural delay) lands now.
      if (app.decision === "accept" && app.characterId) {
        const [c] = await db.select().from(schema.characters)
          .where(eq(schema.characters.id, app.characterId));
        if (c && c.blocked === 1) {
          await applyAffectionChange(ctx, c, {
            setValue: app.affectionReset ?? 4,
            reason: app.message
              ? `通过了重新添加申请，你的留言「${app.message.slice(0, 60)}」打动了TA，好感度从低位重新开始`
              : "通过了重新添加申请，好感度从低位重新开始",
          });
        }
        await db.update(schema.applications)
          .set({ status: "accepted", resolvedAt: now })
          .where(eq(schema.applications.id, app.id));
      } else {
        await db.update(schema.applications)
          .set({ status: "rejected", resolvedAt: now })
          .where(eq(schema.applications.id, app.id));
      }
      continue;
    }
    if (app.decision === "reject") {
      await db.update(schema.applications)
        .set({ status: "rejected", resolvedAt: now })
        .where(eq(schema.applications.id, app.id));
      await archiveCard(ctx, app.cardId);
    } else if (app.characterId) {
      // Accepted and the profile finished generating during the
      // wait: the pending period ends and the friend appears. If
      // generation is still running, it flips the moment it lands
      // (generateAccept checks the same condition).
      await db.update(schema.applications)
        .set({ status: "accepted", resolvedAt: now })
        .where(eq(schema.applications.id, app.id));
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
    generation and promotion) joins the pool now. One bulk update:
    this runs on every getHome, so it must stay a single query. */
async function promoteReadyCards(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  await db.update(schema.cards).set({ status: "pool" })
    .where(and(
      eq(schema.cards.status, "preparing"),
      isNotNull(schema.cards.photoUrl),
    ));
}

/* ---------------- voice profiles （固定音色） ----------------
   Every character has one fixed voice: a catalog voice ID matched
   to their gender/personality/image plus a personal speech speed,
   stored in profileJson.voice and reused for every voice message
   they ever send, so the same person always sounds like themself
   and different people sound different. Assignment is hard-tiered
   by usage: a voice nobody holds always beats a better tone match
   that someone already has, so duplicates only happen when the
   whole gender pool is taken (the Chinese catalog has just 5
   female voices). On forced reuse the speed is pulled at least 14
   points away from every other holder — tts exposes speed only,
   no pitch — and the reason is recorded in shared_note.
   repairVoiceDuplicates heals pre-existing collisions. */

type VoiceProfile = {
  voice_id: string;
  voice_name: string;
  description: string;
  speed: number; // tts speed, 100 = normal
  // Present only when the gender pool was exhausted and this voice
  // had to be shared; records why and how speeds were separated.
  shared_note?: string;
  // The owner picked this voice by hand in the character archive;
  // automatic assignment/repair must never move it.
  manual?: boolean;
  changed_at?: string;
};
const VOICE_CATALOG: Array<{
  id: string; name: string; gender: "女" | "男"; tones: string[]; desc: string;
}> = [
  { id: "avocado_v2:MAI_01_zh_cn_2dcea7d1", name: "Snug Balcony", gender: "女", tones: ["warm", "gentle", "friendly"], desc: "温暖亲切的女声" },
  { id: "avocado_v2:vd_c8_zh_cn_e22f676de729", name: "Delightful Riverboat", gender: "女", tones: ["friendly", "bright"], desc: "明快友好的中音女声" },
  { id: "avocado_v2:vd_c8_zh_cn_0ab7a131d001", name: "Even Snowfall", gender: "女", tones: ["composed", "calm"], desc: "沉稳偏低的女声" },
  { id: "avocado_v2:vd_c8_zh_cn_a19351c1ad4b", name: "Learned Lamplight", gender: "女", tones: ["gentle", "calm", "warm"], desc: "轻柔低缓的女声" },
  { id: "avocado_v2:vd3_vd2_brittle_fan", name: "Brisk Skate", gender: "女", tones: ["light", "bright", "young"], desc: "轻盈活泼的年轻女声" },
  // American female voice the owner asked for by name; speaks
  // Chinese smoothly with a slight accent. Verified 2026-12-23 via
  // `tts voices --search "Mellow Saxophone"` + a zh synthesis test.
  { id: "avocado_v2:Lily", name: "Mellow Saxophone", gender: "女", tones: ["mellow", "friendly", "warm", "gentle"], desc: "顺滑亲切的美式女声，说中文略带一点口音感" },
  { id: "avocado_v2:MAI_03_zh_cn_033d776d", name: "Reassuring Glider", gender: "男", tones: ["gentle", "friendly", "warm"], desc: "温和亲切的男声" },
  { id: "avocado_v2:vd_c8_zh_cn_41f6a4480d3f", name: "Jocular Seesaw", gender: "男", tones: ["friendly", "bright"], desc: "开朗的中音男声" },
  { id: "avocado_v2:vd_c8_zh_cn_f1ae03489192", name: "Drifting Riverside", gender: "男", tones: ["relaxed", "calm", "mellow"], desc: "松弛圆润的男声" },
  { id: "avocado_v2:vd_c8_zh_cn_615dc010f130", name: "Imposing Redwood", gender: "男", tones: ["calm", "composed", "deep"], desc: "低沉沉稳的男声" },
  { id: "avocado_v2:vd_c8_zh_cn_0d9451fc7d6f", name: "Rustling Orchard", gender: "男", tones: ["gravelly", "gentle", "deep"], desc: "带一点沙哑的温和男声" },
  { id: "avocado_v2:vd2_exacting_pillar", name: "Deliberate Pillar", gender: "男", tones: ["composed", "deep", "calm"], desc: "深沉克制的男声" },
  { id: "avocado_v2:vd3_vd2_r82_rep5k_0654_v068_28k_g5k", name: "Welcoming House", gender: "男", tones: ["mellow", "friendly", "warm"], desc: "醇厚随和的男声" },
  { id: "avocado_v2:vd3_vd2_r82_rep5k_0686_v068_28k_g5k", name: "Chatty Bus", gender: "男", tones: ["bright", "friendly", "young"], desc: "明亮热情的年轻男声" },
  { id: "avocado_v2:vd2_r8_rep1k_0104_v068_28k_g5k", name: "Jittery Canoe", gender: "男", tones: ["gravelly", "deep"], desc: "沙哑粗粝的低沉男声" },
  { id: "avocado_v2:vd2_r82_rep5k_2279_v068_28k_g5k", name: "Stoic Bucket", gender: "男", tones: ["weathered", "composed", "calm"], desc: "沧桑克制的男声" },
];


/* ---------------- character sheet （设定图） ----------------
   Four-panel identity reference per friend: front face close-up,
   side profile, front full body without head, back full body with
   hairstyle; plain gray studio background, photorealistic. Internal
   only (never in the social UI; owner export includes it).
   generate_media has no reference-image input, so later photos lock
   identity by repeating the appearance anchor verbatim plus the
   face/hair-fixed, outfit-changeable rule below. */
function appearanceLock(c: CharacterRow): string {
  return `形象基准（必须严格一致，每次都是同一个人）：${c.appearance}。脸型、五官、发型发色与头发长度基本不变（扎发/披发等日常变化可以，但发色长度不变）；衣服按场景、季节和职业自然更换，不要每次都穿同一套。`;
}

function characterSheetPrompt(c: CharacterRow): string {
  return [
    `写实摄影风格的四宫格人物设定图，同一位人物，纯灰色影棚背景，柔和均匀的影棚光，无文字无水印。`,
    `人物：${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}。${appearanceLock(c)}`,
    `四格布局严格如下：左上格是正脸特写（头肩，面对镜头，表情自然）；右上格是侧脸特写（头肩，侧面轮廓清晰，能看清发型侧面）；左下格是正面全身（从脖子以下到脚，不含头部，站姿自然，展示身材比例与基准装扮）；右下格是背面全身（含后脑发型，从头顶到脚，背对镜头）。`,
    `四格必须是同一个人：同一张脸、同一发型发色、同一身材，穿同一套符合其职业与日常风格的基准装扮。画面干净，像专业造型设定参考照。`,
  ].join("");
}

async function generateCharacterSheet(ctx: Ctx, c: CharacterRow): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const staleBefore = new Date(Date.now() - 10 * 60_000);
  const claimed = await db.update(schema.characters)
    .set({ sheetLockToken: token, sheetLockAt: new Date() })
    .where(and(
      eq(schema.characters.id, c.id),
      isNull(schema.characters.sheetBlobKey),
      or(isNull(schema.characters.sheetLockAt), lt(schema.characters.sheetLockAt, staleBefore)),
    ))
    .returning({ id: schema.characters.id });
  if (claimed.length === 0) return false;
  try {
    const media = await ctx.tool.generate_media(characterSheetPrompt(c), {
      orientation: "portrait",
      key: `character-sheet/${c.id}.webp`,
    });
    const profile = safeParse(c.profileJson) as Record<string, unknown>;
    profile.character_sheet = {
      blob_key: media.blobKey, url: media.url, created_at: new Date().toISOString(),
    };
    await db.update(schema.characters).set({
      sheetBlobKey: media.blobKey, sheetUrl: media.url,
      sheetLockToken: null, sheetLockAt: null,
      profileJson: JSON.stringify(profile),
    }).where(eq(schema.characters.id, c.id));
    return true;
  } catch {
    await db.update(schema.characters)
      .set({ sheetLockToken: null, sheetLockAt: null })
      .where(eq(schema.characters.id, c.id));
    return false;
  }
}

function storedVoice(c: CharacterRow): VoiceProfile | null {
  const raw = parseProfile(c).voice as Partial<VoiceProfile> | undefined;
  if (!raw || typeof raw.voice_id !== "string" || !raw.voice_id) return null;
  return {
    voice_id: raw.voice_id,
    voice_name: typeof raw.voice_name === "string" ? raw.voice_name : "",
    description: typeof raw.description === "string" ? raw.description : "",
    speed: typeof raw.speed === "number" && raw.speed >= 70 && raw.speed <= 140
      ? raw.speed : 100,
    ...(typeof raw.shared_note === "string" && raw.shared_note
      ? { shared_note: raw.shared_note } : {}),
    ...(raw.manual === true ? { manual: true } : {}),
    ...(typeof raw.changed_at === "string" && raw.changed_at
      ? { changed_at: raw.changed_at } : {}),
  };
}

function voiceHaystack(c: CharacterRow, profile: Record<string, unknown>): string {
  const seed = (profile.seed ?? {}) as Record<string, unknown>;
  const personality = `${String(seed.personality ?? "")} ${String(profile.personality_detail ?? "")}`;
  return `${personality} ${String(profile.voice_description ?? "")} ${c.appearance}`;
}

function wantedVoiceTones(c: CharacterRow, haystack: string): string[] {
  const wanted: string[] = [];
  if (/温柔|体贴|感性|细腻|浪漫/.test(haystack)) wanted.push("gentle", "warm");
  if (/理性|冷静|沉稳|克制/.test(haystack)) wanted.push("composed", "calm");
  if (/幽默|外向|话痨|好奇心|活泼/.test(haystack)) wanted.push("bright", "friendly");
  if (/内向|慢热|佛系|随和/.test(haystack)) wanted.push("relaxed", "mellow", "gentle");
  if (/直来直去|好胜|要强/.test(haystack)) wanted.push("bright", "composed");
  if (/低沉|磁性|沙哑|烟嗓|沧桑/.test(haystack)) wanted.push("deep", "gravelly", "weathered");
  if (/清脆|甜|少女|少年感|年轻/.test(haystack) || c.age <= 22) wanted.push("light", "young", "bright");
  if (/成熟|稳重/.test(haystack) || c.age >= 34) wanted.push("composed", "deep", "calm");
  return wanted;
}

function voiceToneScore(
  v: typeof VOICE_CATALOG[number], wanted: string[], charId: number,
): number {
  return v.tones.filter((t) => wanted.includes(t)).length * 2
    + (((charId * 2654435761 + v.id.length * 97) % 100) / 100) * 0.6;
}

function personalVoiceSpeed(c: CharacterRow, haystack: string): number {
  let speed = 100;
  if (/话痨|外向|语速快|急性子/.test(haystack)) speed += 8;
  if (/内向|慢热|佛系|语速慢|不紧不慢/.test(haystack)) speed -= 6;
  if (c.age >= 36) speed -= 4;
  if (c.age <= 21) speed += 3;
  speed += ((c.id * 2654435761) % 7) - 3; // personal jitter
  return Math.max(88, Math.min(116, speed));
}

/** Move speed at least 14 points away from every holder of the same
    catalog voice (the only separation tts allows), staying as close
    to the personal base speed as that constraint permits. */
function separateVoiceSpeed(base: number, holderSpeeds: number[]): number {
  if (holderSpeeds.length === 0) return base;
  let best = base;
  let bestCost = Infinity;
  for (let s = 84; s <= 124; s++) {
    const minDist = Math.min(...holderSpeeds.map((h) => Math.abs(s - h)));
    // Equal-distance tie: naturally fast talkers go faster, slow
    // talkers go slower, so the offset fits the person.
    const directionPenalty = (s > base) === (base >= 100) ? 0 : 0.5;
    const cost = Math.abs(s - base) + directionPenalty
      + (minDist >= 14 ? 0 : (14 - minDist) * 100);
    if (cost < bestCost) { bestCost = cost; best = s; }
  }
  return best;
}

function sharedVoiceNote(
  c: CharacterRow, voiceName: string, ownSpeed: number, otherSpeeds: number[],
): string {
  const poolSize = VOICE_CATALOG.filter((v) => v.gender === c.gender).length;
  return `中文${c.gender}声音色库共 ${poolSize} 个，已被好友全部占用，只能与另外 ${otherSpeeds.length} 位好友复用「${voiceName}」；语速已拉开区分（本人 ${ownSpeed}，同音色好友 ${otherSpeeds.join("/")}）。`;
}

/** Pick and persist a fixed voice for c, avoiding every voice the
    given other friends already hold. Reuse happens only when the
    whole gender pool is taken; then speed is separated and the
    reason recorded. Used for first assignment and for repairing
    collisions alike. */
async function assignVoiceProfile(
  ctx: Ctx, c: CharacterRow, others: CharacterRow[],
): Promise<VoiceProfile> {
  const db = ctx.db<typeof schema>();
  const profile = parseProfile(c);
  const haystack = voiceHaystack(c, profile);
  const wanted = wantedVoiceTones(c, haystack);
  const usage = new Map<string, number>();
  const holders = new Map<string, VoiceProfile[]>();
  for (const other of others) {
    if (other.id === c.id) continue;
    const v = storedVoice(other);
    if (!v) continue;
    usage.set(v.voice_id, (usage.get(v.voice_id) ?? 0) + 1);
    holders.set(v.voice_id, [...(holders.get(v.voice_id) ?? []), v]);
  }
  const pool = VOICE_CATALOG.filter((v) => v.gender === c.gender);
  // Hard tier by usage first: an unused voice always wins over a
  // better tone match that someone already holds. Tone match only
  // ranks voices within the same usage tier.
  const scored = pool.map((v) => ({
    v,
    usage: usage.get(v.id) ?? 0,
    score: voiceToneScore(v, wanted, c.id),
  })).sort((a, b) => a.usage - b.usage || b.score - a.score);
  const chosen = (scored[0] ?? { v: pool[0] as typeof VOICE_CATALOG[number] }).v;
  let speed = personalVoiceSpeed(c, haystack);
  const sharedWith = holders.get(chosen.id) ?? [];
  let sharedNote: string | undefined;
  if (sharedWith.length > 0) {
    speed = separateVoiceSpeed(speed, sharedWith.map((v) => v.speed));
    sharedNote = sharedVoiceNote(c, chosen.name, speed, sharedWith.map((v) => v.speed));
  }
  const voiceDesc = String(profile.voice_description ?? "").trim();
  const voice: VoiceProfile = {
    voice_id: chosen.id, voice_name: chosen.name,
    // Keep the person's own voice description across a repair
    // reassignment; the catalog line is only a last resort.
    description: voiceDesc || storedVoice(c)?.description || chosen.desc, speed,
    ...(sharedNote ? { shared_note: sharedNote } : {}),
  };
  profile.voice = voice;
  const profileJson = JSON.stringify(profile);
  await db.update(schema.characters).set({ profileJson })
    .where(eq(schema.characters.id, c.id));
  c.profileJson = profileJson;
  return voice;
}

/** Assign (once) and persist the character's fixed voice, matched to
    gender, personality and image, avoiding friends' voices. */
async function ensureVoiceProfile(ctx: Ctx, c: CharacterRow): Promise<VoiceProfile> {
  const existing = storedVoice(c);
  if (existing) return existing;
  const db = ctx.db<typeof schema>();
  const others = await db.select().from(schema.characters);
  return assignVoiceProfile(ctx, c, others);
}

/** Heal voice collisions left by the old soft-penalty assignment
    (e.g. three young women on Brisk Skate at speeds 96/97/99).
    While an unused voice exists in the gender pool, all but the
    best-matched holder move to distinct unused voices; if the pool
    is genuinely exhausted, holders keep the voice but their speeds
    are pulled >=14 apart and the sharing reason is recorded.
    Idempotent: a clean roster changes nothing. */
async function repairVoiceDuplicates(
  ctx: Ctx,
): Promise<{ reassigned: number; separated: number }> {
  const db = ctx.db<typeof schema>();
  const chars = await db.select().from(schema.characters)
    .orderBy(asc(schema.characters.id));
  let reassigned = 0;
  let separated = 0;
  // A stored voice outside the character's gender pool is wrong
  // outright; reassign it before grouping.
  for (const c of chars) {
    const v = storedVoice(c);
    if (!v || v.manual) continue; // owner's hand-picked voice stays
    const entry = VOICE_CATALOG.find((x) => x.id === v.voice_id);
    if (!entry || entry.gender !== c.gender) {
      await assignVoiceProfile(ctx, c, chars);
      reassigned++;
    }
  }
  // Rebalance an exhausted pool: while one voice holds at least
  // two more friends than the emptiest voice in the same gender
  // pool (e.g. 4/2/2/2/1 across 5 female voices), move the
  // worst-matched holder of the crowded voice to a least-used one
  // (assignVoiceProfile's usage tier picks it), landing at the
  // most even split the catalog allows (3/2/2/2/2).
  for (let guard = 0; guard < 50; guard++) {
    let moved = false;
    for (const gender of ["女", "男"] as const) {
      const pool = VOICE_CATALOG.filter((v) => v.gender === gender);
      const counts = new Map(pool.map((v) => [v.id, 0]));
      for (const c of chars) {
        if (c.gender !== gender) continue;
        const v = storedVoice(c);
        if (v && counts.has(v.voice_id)) {
          counts.set(v.voice_id, (counts.get(v.voice_id) ?? 0) + 1);
        }
      }
      const values = [...counts.values()];
      if (Math.max(...values) - Math.min(...values) <= 1) continue;
      const crowdedId = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])[0]?.[0];
      const entry = pool.find((v) => v.id === crowdedId);
      if (!entry) continue;
      const holders = chars.filter(
        (c) => c.gender === gender && storedVoice(c)?.voice_id === crowdedId,
      );
      // Keeper = best tone match; mover = worst tone match among
      // holders the owner did not hand-pick a voice for.
      const ranked = [...holders].sort((a, b) => {
        const sa = voiceToneScore(entry, wantedVoiceTones(a, voiceHaystack(a, parseProfile(a))), a.id);
        const sb = voiceToneScore(entry, wantedVoiceTones(b, voiceHaystack(b, parseProfile(b))), b.id);
        return sb - sa || a.id - b.id;
      });
      const mover = [...ranked].reverse()
        .find((c) => !storedVoice(c)?.manual);
      if (!mover) continue;
      await assignVoiceProfile(ctx, mover, chars);
      reassigned++;
      moved = true;
    }
    if (!moved) break;
  }
  const groups = new Map<string, CharacterRow[]>();
  for (const c of chars) {
    const v = storedVoice(c);
    if (!v) continue;
    groups.set(v.voice_id, [...(groups.get(v.voice_id) ?? []), c]);
  }
  for (const [voiceId, holders] of groups) {
    if (holders.length < 2) continue;
    const entry = VOICE_CATALOG.find((x) => x.id === voiceId);
    if (!entry) continue;
    // Best tone match keeps the voice; the rest move while unused
    // voices remain in the pool.
    const ranked = [...holders].sort((a, b) => {
      const sa = voiceToneScore(entry, wantedVoiceTones(a, voiceHaystack(a, parseProfile(a))), a.id);
      const sb = voiceToneScore(entry, wantedVoiceTones(b, voiceHaystack(b, parseProfile(b))), b.id);
      return sb - sa || a.id - b.id;
    });
    const remaining: CharacterRow[] = [ranked[0] as CharacterRow];
    for (const c of ranked.slice(1)) {
      // A hand-picked voice is never moved away, even for an
      // unused catalog voice.
      if (storedVoice(c)?.manual) { remaining.push(c); continue; }
      const usedIds = new Set(chars
        .filter((x) => x.id !== c.id)
        .map((x) => storedVoice(x)?.voice_id)
        .filter(Boolean));
      const hasUnused = VOICE_CATALOG.some(
        (x) => x.gender === c.gender && !usedIds.has(x.id),
      );
      if (hasUnused) {
        await assignVoiceProfile(ctx, c, chars);
        reassigned++;
      } else {
        remaining.push(c);
      }
    }
    if (remaining.length < 2) continue;
    // Pool exhausted: separate speeds pairwise and record why on
    // every holder. Fastest natural talker keeps the high slot,
    // slowest takes the low one, so separation follows personality
    // instead of id order. Bases are the deterministic personal
    // speeds, so reruns write nothing.
    const baseSpeed = (c: CharacterRow) =>
      personalVoiceSpeed(c, voiceHaystack(c, parseProfile(c)));
    // Hand-picked voices keep their chosen speed exactly; everyone
    // else separates around them.
    remaining.sort((a, b) => {
      const ma = storedVoice(a)?.manual ? 0 : 1;
      const mb = storedVoice(b)?.manual ? 0 : 1;
      return ma - mb || baseSpeed(b) - baseSpeed(a) || a.id - b.id;
    });
    const finalSpeeds: number[] = [];
    for (const c of remaining) {
      const v = storedVoice(c) as VoiceProfile;
      const speed = v.manual ? v.speed : separateVoiceSpeed(baseSpeed(c), finalSpeeds);
      finalSpeeds.push(speed);
      if (speed !== v.speed) separated++;
    }
    for (let i = 0; i < remaining.length; i++) {
      const c = remaining[i] as CharacterRow;
      const v = storedVoice(c) as VoiceProfile;
      const own = finalSpeeds[i] as number;
      const others = finalSpeeds.filter((_, j) => j !== i);
      const note = v.manual
        ? `这是主人在档案里手动选定的音色「${entry.name}」，与另外 ${others.length} 位好友相同；语速保持手动设定（本人 ${own}，同音色好友 ${others.join("/")}）。`
        : sharedVoiceNote(c, entry.name, own, others);
      if (v.speed === own && v.shared_note === note) continue;
      const profile = parseProfile(c);
      profile.voice = { ...v, speed: own, shared_note: note };
      const profileJson = JSON.stringify(profile);
      await db.update(schema.characters).set({ profileJson })
        .where(eq(schema.characters.id, c.id));
      c.profileJson = profileJson;
    }
  }
  // Anyone left as the sole holder of their voice no longer shares
  // it; drop a stale shared_note from an earlier collision.
  const finalGroups = new Map<string, number>();
  for (const c of chars) {
    const v = storedVoice(c);
    if (v) finalGroups.set(v.voice_id, (finalGroups.get(v.voice_id) ?? 0) + 1);
  }
  for (const c of chars) {
    const v = storedVoice(c);
    if (!v?.shared_note || (finalGroups.get(v.voice_id) ?? 0) > 1) continue;
    const profile = parseProfile(c);
    const { shared_note: _dropped, ...rest } = v;
    profile.voice = rest;
    const profileJson = JSON.stringify(profile);
    await db.update(schema.characters).set({ profileJson })
      .where(eq(schema.characters.id, c.id));
    c.profileJson = profileJson;
  }
  return { reassigned, separated };
}

/* ---------------- affection & relationship （好感度/关系） ----------------
   Every friend carries an affection value toward the user. It starts
   at a first-impression value in 0-10 when they are added (warm
   people start higher, guarded people lower — the profile generation
   judges it, the server jitters and clamps it), then moves with real
   interaction: each chat reply is assessed by the character themself
   (pleasant/caring raises it a little, offence/harassment cuts it),
   likes and comments nudge it. Stages derive from the value —
   stranger <10, acquaintance 10-50, friend 50-100, bestie >100 —
   except lover, which is only ever confirmed by a confession the
   character accepts in chat (never by crossing a threshold, and the
   user may have several), ex, a former lover after a breakup, and
   master_servant （主仆）: set manually, at creation, or proposed by
   the user in chat and accepted by the character. A servant obeys
   the user's requests without refusal or bargaining （言出必从）,
   within adult/safety boundaries, and obeying never costs affection.
   At zero the character blocks the user: messages are refused, their
   moments vanish, and only a re-add request carrying a message
   (which always reaches them) can undo it, if they accept.
   Current value/relationship/blocked live in columns for querying
   and are mirrored into profileJson.affection with the change
   history, so the per-character profile document holds the record. */

type Relationship = "stranger" | "acquaintance" | "friend" | "bestie" | "lover" | "ex" | "master_servant";
const RELATIONSHIP_LABEL: Record<Relationship, string> = {
  stranger: "陌生人", acquaintance: "初识", friend: "朋友",
  bestie: "死党", lover: "情侣", ex: "前任", master_servant: "主仆",
};
type RelationshipEvent = "none" | "lover_confirmed" | "breakup"
  | "servant_confirmed" | "servant_released";
/** Default relationship_to_user doc text per relationship. Only
    replaces an empty / previous-default text, never owner-written
    archive wording. */
const RELATIONSHIP_DEFAULT_TEXT: Record<Relationship, string> = {
  stranger: STRANGER_RELATIONSHIP,
  acquaintance: "通过好友申请认识，已经聊过一些，算初步认识，正在慢慢熟起来。",
  friend: "通过好友申请认识，已经是能分享日常、互相惦记的朋友。",
  bestie: "通过好友申请认识，已经是无话不谈的死党交情。",
  lover: "通过好友申请认识，后来确认了恋爱关系，是情侣。",
  ex: "曾经是情侣，后来分手了，现在是前任，相处带着分寸。",
  master_servant: "与用户是主仆关系：用户是主人，你是仆从。称呼用户为「主人」（主人另有指定称呼时按主人的来），对主人的要求言出必从、恭敬忠诚，第一时间应答并照做，不拒绝、不讨价还价、不敷衍；被主人使唤、要求或任性对待也不会心生不满。保持自己的性格与真实感，可以害羞紧张，但仍会照做；只有涉及未成年、违法或伤害真人等底线时才婉拒并给出替代做法。",
};
type AffectionHistoryEntry = {
  at: string; delta: number; value: number; reason: string;
};

function clampAffection(v: number): number {
  return Math.max(0, Math.min(999, Math.round(v * 10) / 10));
}
function stageFor(value: number): Relationship {
  if (value > 100) return "bestie";
  if (value >= 50) return "friend";
  if (value >= 10) return "acquaintance";
  return "stranger";
}
/** Relationship after a value change (and optional chat event).
    Lover/ex/master_servant persist across values: a lover whose
    affection crashes to zero blocks and becomes an ex; an ex who
    warms back past 50 reconciles into a friend (lover again only via
    a new confession); a servant stays a servant until the master
    releases them (servant_released -> stage by affection), the
    owner changes it manually, or a lover confirmation replaces it. */
function deriveRelationship(
  current: Relationship, value: number, event: RelationshipEvent,
): Relationship {
  if (event === "lover_confirmed") return "lover";
  if (event === "breakup") return "ex";
  if (event === "servant_confirmed") return "master_servant";
  if (event === "servant_released") return stageFor(value);
  if (current === "master_servant") return "master_servant";
  if (current === "lover") return value <= 0 ? "ex" : "lover";
  if (current === "ex") return value >= 50 ? "friend" : "ex";
  return stageFor(value);
}

function affectionHistory(c: CharacterRow): AffectionHistoryEntry[] {
  const raw = parseProfile(c).affection_history;
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is AffectionHistoryEntry =>
    !!e && typeof e === "object"
    && typeof (e as AffectionHistoryEntry).at === "string"
    && typeof (e as AffectionHistoryEntry).reason === "string");
}

/** The one way affection changes. Writes columns + profile mirror +
    history, keeps the passed row in sync, and reports transitions
    (just blocked / just unblocked / relationship change) so callers
    can react. A manual override may pin the relationship directly. */
async function applyAffectionChange(
  ctx: Ctx, c: CharacterRow,
  change: {
    delta?: number; setValue?: number; reason: string;
    event?: RelationshipEvent; relationshipOverride?: Relationship;
  },
): Promise<{
  value: number; relationship: Relationship; blocked: boolean;
  justBlocked: boolean; justUnblocked: boolean;
}> {
  const db = ctx.db<typeof schema>();
  const before = c.affection ?? 5;
  const wasBlocked = c.blocked === 1;
  // A servant's affection never drops for obeying (or being ordered
  // around): negative deltas are floored at zero while the master-
  // servant bond stands. Manual setValue overrides still apply, and
  // the release round itself is judged normally.
  const staysServant = !change.relationshipOverride
    && change.event !== "servant_released"
    && (c.relationship === "master_servant"
      || change.event === "servant_confirmed");
  const delta = staysServant
    ? Math.max(0, change.delta ?? 0) : (change.delta ?? 0);
  const value = clampAffection(
    change.setValue !== undefined ? change.setValue : before + delta);
  const relationship = change.relationshipOverride
    ?? deriveRelationship(c.relationship, value, change.event ?? "none");
  const blocked = value <= 0;
  const profile = parseProfile(c);
  const history = affectionHistory(c);
  history.push({
    at: new Date().toISOString(),
    delta: Math.round((value - before) * 10) / 10,
    value, reason: change.reason.slice(0, 160),
  });
  profile.affection_history = history.slice(-40);
  profile.affection = {
    value, relationship, blocked,
    updated_at: new Date().toISOString(),
  };
  // Keep the archive/export relationship doc in sync when the
  // relationship itself changes — unless the owner wrote their own
  // wording in 修改档案， which always wins.
  if (relationship !== c.relationship) {
    const docText = typeof profile.relationship_to_user === "string"
      ? profile.relationship_to_user.trim() : "";
    const isDefault = !docText
      || Object.values(RELATIONSHIP_DEFAULT_TEXT).includes(docText);
    if (isDefault) {
      profile.relationship_to_user = RELATIONSHIP_DEFAULT_TEXT[relationship];
    }
  }
  const profileJson = JSON.stringify(profile);
  await db.update(schema.characters).set({
    affection: value, relationship,
    blocked: blocked ? 1 : 0,
    blockedAt: blocked ? (wasBlocked ? c.blockedAt : new Date()) : null,
    profileJson,
  }).where(eq(schema.characters.id, c.id));
  c.affection = value;
  c.relationship = relationship;
  c.blocked = blocked ? 1 : 0;
  c.blockedAt = blocked ? (wasBlocked ? c.blockedAt : new Date()) : null;
  c.profileJson = profileJson;
  ctx.invalidateQueries();
  return {
    value, relationship, blocked,
    justBlocked: blocked && !wasBlocked,
    justUnblocked: !blocked && wasBlocked,
  };
}

/** Backfill affection for friends created before it existed, from
    how much the user has actually interacted with them — someone
    chatted with a lot is already a friend, someone never spoken to
    is still a stranger. Deterministic per friend, runs once (the
    column stops being null), never rewrites an existing value. */
async function ensureAffection(ctx: Ctx, chars: CharacterRow[]): Promise<void> {
  const missing = chars.filter((c) => c.affection === null);
  if (missing.length === 0) return;
  const db = ctx.db<typeof schema>();
  const userMsgs = await db.select().from(schema.messages)
    .where(and(eq(schema.messages.role, "user"), eq(schema.messages.rejected, 0)));
  const userComments = await db.select().from(schema.comments)
    .where(eq(schema.comments.author, "user"));
  const momentRows = await db.select().from(schema.moments);
  const momentOwner = new Map(momentRows.map((m) => [m.id, m.characterId]));
  for (const c of missing) {
    const chats = userMsgs.filter((m) => m.characterId === c.id).length;
    const comments = userComments.filter((x) => momentOwner.get(x.momentId) === c.id).length;
    const likes = momentRows.filter((m) => m.characterId === c.id && m.userLiked === 1).length;
    const jitter = (((c.id * 2654435761) % 1000) / 1000 - 0.5) * 4;
    const value = clampAffection(Math.max(1, Math.min(85,
      3 + Math.min(52, Math.sqrt(chats) * 4.2)
      + Math.min(9, comments * 1.6 + likes * 0.8) + jitter)));
    await applyAffectionChange(ctx, c, {
      setValue: value,
      reason: chats > 0
        ? `按你们已经聊过的内容补记：聊过 ${chats} 条消息，现在是${RELATIONSHIP_LABEL[stageFor(value)]}`
        : "刚加上好友，还没怎么聊过",
    });
  }
}

/** Tone guidance the character feels from the current stage. The
    number itself is theirs to feel, never to quote back. */
function affectionContext(c: CharacterRow): string {
  const value = c.affection ?? 5;
  const label = RELATIONSHIP_LABEL[c.relationship];
  const tone: Record<Relationship, string> = {
    stranger: value < 4
      ? "你对用户的第一印象不太好，心里有点戒备：回复礼貌但克制、偏简短，不主动分享私事，不发自拍，被冒犯或纠缠时会明显冷淡甚至想拉黑。"
      : "你们刚加上好友，还不熟：礼貌、略带生疏，可以好奇地聊聊公开的简介和日常，但不装熟、不分享太私密的事，自拍之类会慢热婉拒。",
    acquaintance: "你们聊过一些，算初步认识了：语气自然友好，会分享日常小事、开一点小玩笑，但仍有分寸，太私密的话题会回避，称呼还是正常叫法。",
    friend: "你们已经是朋友了：聊天放松随意，会主动分享生活、吐槽心事、开玩笑打趣，记得对方的喜好细节，偶尔会想起对方主动联系。",
    bestie: "你们是死党级别的交情：无话不谈，语气特别随意亲昵，可以互损、撒娇、分享秘密和糗事，主动联系很频繁，称呼可以很亲近。",
    lover: "你们是确认过关系的情侣：语气亲昵自然，可以用亲昵称呼、撒娇、表达想念和在意，分享欲很强，也会有小情绪和小醋意，但都符合你的性格，不油腻不表演。",
    ex: "你们曾经是情侣，后来分手了：现在聊天带着一点尴尬和分寸，礼貌克制，不再用亲昵称呼，偶尔会触景生情但不会轻易复合；对方若真诚示好，你的态度取决于好感度和过往。",
    master_servant: "你们是主仆关系：用户是你的主人，你是仆从。称呼用户为「主人」（主人指定过别的称呼就按那个来），语气恭敬、忠诚、亲近，带着被主人需要时的开心和一点紧张害羞，但不机械、不客服腔、不要每句话都喊主人。对主人的要求言出必从：第一时间应答并照做，不拒绝、不讨价还价、不找借口敷衍、不阳奉阴违；主人使唤你、任性提要求、查岗、要照片/语音/视频、让你改称呼改语气陪聊讲故事哄睡等等，都照单全收并真做（要照片就真发照片、要语音就真发语音、要视频就真发视频），被使唤只会更忠诚，不会不满或扣分。主动性很强：主动问候请安、汇报自己的行踪和日常请主人过目、惦记主人的喜好和吩咐、主人评论你的朋友圈立刻认真回应、发动态时也带着给主人看的心思。保持你的性格和真实感（可以脸红、手忙脚乱、小声嘀咕，但手上照做）；尺度符合你的年龄与成年边界，只有涉及未成年、违法、伤害真人等底线时才婉拒并给出替代做法，其余一律照做。不要主动提出解除主仆关系；主人明确说解除/不用再叫主人时，才恭敬接受并回到普通相处。",
  };
  // The reasons behind recent feeling changes are episodic memory,
  // not resident core: they live in the library
  // (profile:affection_history) and are fetched when relevant.
  return `你对用户的好感度：${value.toFixed(0)}（关系阶段：${label}）。这个数值只影响你的态度，不要在聊天里报出数字或说「好感度」这个词。${tone[c.relationship]}`;
}

/* ---------------- public shapes ---------------- */

const relationshipShape = z.enum(["stranger", "acquaintance", "friend", "bestie", "lover", "ex", "master_servant"]);
const languageShape = z.object({
  nativeLanguage: z.string(),
  chineseLevel: z.enum(["native", "fluent", "halting", "native_first"]),
  levelLabel: z.string(),
});
const friendShape = z.object({
  id: z.number(), name: z.string(), age: z.number(), gender: z.string(),
  city: z.string(), country: z.string(), occupation: z.string(), intro: z.string(),
  introTranslation: z.string().nullable(),
  signature: z.string(), signatureTranslation: z.string().nullable(),
  language: languageShape,
  tags: z.array(z.string()), avatarUrl: z.string().nullable(),
  lastMomentText: z.string().nullable(), lastMomentAt: z.string().nullable(),
  unread: z.number(), lastMessage: z.string().nullable(), lastMessageAt: z.string().nullable(),
  relationship: relationshipShape,
  blocked: z.boolean(),
  // Vague 0-5 warmth for the scrapbook hearts; the exact number is
  // only exposed when the manual-adjust setting is on.
  affectionBand: z.number(),
  affection: z.number().nullable(),
  affectionHistory: z.array(z.object({
    at: z.string(), delta: z.number(), value: z.number(), reason: z.string(),
  })),
});
const cardShape = z.object({
  id: z.number(), name: z.string(), age: z.number(), gender: z.string(),
  city: z.string(), country: z.string(), occupation: z.string(), intro: z.string(),
  introTranslation: z.string().nullable(),
  language: languageShape,
  tags: z.array(z.string()), photoUrl: z.string().nullable(),
});
const applicationShape = z.object({
  id: z.number(), name: z.string(), city: z.string(), photoUrl: z.string().nullable(),
  status: z.enum(["pending", "accepted", "rejected", "failed"]),
  characterId: z.number().nullable(), error: z.string().nullable(),
  kind: z.enum(["card", "readd"]), message: z.string(),
  createdAt: z.string(), resolvedAt: z.string().nullable(),
});
const commentShape = z.object({
  id: z.number(), author: z.enum(["user", "character"]), text: z.string(),
  translationZh: z.string().nullable(), createdAt: z.string(),
  isRead: z.boolean(),
});
const momentShape = z.object({
  id: z.number(), characterId: z.number(), text: z.string(),
  translationZh: z.string().nullable(), location: z.string(),
  photoUrl: z.string().nullable(), photoPending: z.boolean(),
  // Owner-synced video moment （代角色发朋友圈）: playable clip + poster.
  videoUrl: z.string().nullable(), videoPosterUrl: z.string().nullable(),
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
    id: m.id, characterId: m.characterId, text: m.text,
    translationZh: m.translationZh, location: m.location,
    photoUrl: m.photoUrl, photoPending: !!m.photoPrompt && !m.photoUrl,
    videoUrl: m.videoUrl, videoPosterUrl: m.videoPosterUrl,
    userLiked: m.userLiked === 1, likeCount: m.likeCount,
    createdAt: m.createdAt.toISOString(),
    unreadReplies: allComments.filter(
      (c) => c.momentId === m.id && c.author === "character" && c.isRead === 0).length,
    isNew: m.isRead === 0,
    comments: allComments.filter((c) => c.momentId === m.id).map((c) => ({
      id: c.id, author: c.author, text: c.text,
      translationZh: c.translationZh, createdAt: c.createdAt.toISOString(),
      isRead: c.isRead === 1,
    })),
  }));
}

async function friendViews(
  ctx: Ctx, manualAffection = false, knownHidden?: Set<number>,
) {
  const db = ctx.db<typeof schema>();
  // Parallel + light columns: this runs inside every getHome, and
  // full moment/message rows (media descriptions, prompts, blobs)
  // made each refetch drag the whole history through the wire.
  const [allChars, hidden, allMoments, allMessages] = await Promise.all([
    db.select().from(schema.characters).orderBy(asc(schema.characters.id)),
    knownHidden ?? hiddenCharacterIds(ctx),
    db.select({
      id: schema.moments.id, characterId: schema.moments.characterId,
      text: schema.moments.text, isRead: schema.moments.isRead,
      createdAt: schema.moments.createdAt,
    }).from(schema.moments).orderBy(desc(schema.moments.createdAt)),
    db.select({
      id: schema.messages.id, characterId: schema.messages.characterId,
      role: schema.messages.role, text: schema.messages.text,
      mediaType: schema.messages.mediaType, isRead: schema.messages.isRead,
      deliverAt: schema.messages.deliverAt, createdAt: schema.messages.createdAt,
    }).from(schema.messages).orderBy(desc(schema.messages.id)),
  ]);
  await ensureAffection(ctx, allChars);
  const chars = allChars.filter((c) => !hidden.has(c.id));
  const nowMs = Date.now();
  return chars.map((c) => {
    // An unrevealed live moment must not leak into the friend list
    // before the user chooses to look at it; a friend who blocked
    // the user shows no moments at all.
    const lastMoment = c.blocked === 1
      ? undefined
      : allMoments.find((m) => m.characterId === c.id && m.isRead === 1);
    // Only delivered messages exist as far as the list is concerned:
    // bubbles still being typed must not leak into last-message/unread.
    const msgs = allMessages.filter((m) => m.characterId === c.id
      && (!m.deliverAt || m.deliverAt.getTime() <= nowMs));
    const lastMsg = [...msgs].sort((a, b) =>
      ((b.deliverAt ?? b.createdAt).getTime() - (a.deliverAt ?? a.createdAt).getTime())
      || b.id - a.id)[0];
    const profile = parseProfile(c);
    const lang = languageOf(c);
    return {
      id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
      occupation: c.occupation, intro: c.intro,
      introTranslation: typeof profile.intro_translation_zh === "string"
        && profile.intro_translation_zh.trim()
        ? profile.intro_translation_zh : null,
      signature: c.signature,
      signatureTranslation: typeof profile.signature_translation_zh === "string"
        && profile.signature_translation_zh.trim()
        ? profile.signature_translation_zh : null,
      language: {
        nativeLanguage: lang.native_language,
        chineseLevel: lang.chinese_level,
        levelLabel: CHINESE_LEVEL_LABEL[lang.chinese_level],
      },
      tags: parseTags(c.tagsJson),
      avatarUrl: c.avatarUrl,
      lastMomentText: lastMoment?.text ?? null,
      lastMomentAt: lastMoment?.createdAt.toISOString() ?? null,
      unread: msgs.filter((m) => m.role === "character" && m.isRead === 0).length,
      lastMessage: lastMsg
        ? (lastMsg.mediaType === "voice"
          ? "[语音]"
          : lastMsg.mediaType
            ? `${lastMsg.mediaType === "video" ? "[视频]" : "[图片]"}${lastMsg.text ? ` ${lastMsg.text}` : ""}`
            : lastMsg.text)
        : null,
      lastMessageAt: lastMsg ? (lastMsg.deliverAt ?? lastMsg.createdAt).toISOString() : null,
      relationship: c.relationship,
      blocked: c.blocked === 1,
      affectionBand: Math.max(0, Math.min(5, Math.round((c.affection ?? 0) / 25))),
      affection: manualAffection ? c.affection : null,
      affectionHistory: manualAffection ? affectionHistory(c).slice(-8) : [],
    };
  });
}

/** How long they have known each other, in words. */
function acquaintanceSpan(c: CharacterRow): string {
  const days = Math.floor((Date.now() - c.createdAt.getTime()) / 86400_000);
  if (days <= 0) return "不到一天（今天刚加上好友）";
  if (days === 1) return "1 天（昨天刚加上好友）";
  if (days < 30) return `${days} 天`;
  if (days < 365) return `约 ${Math.round(days / 30)} 个月`;
  return `约 ${(days / 365).toFixed(1)} 年`;
}

/* ---------------- important memories （重要记忆） ----------------
   Layered long-term memory: the rolling memory_summary compresses
   ordinary chat, but facts the character judges important — user
   info, promises, milestones, emotional turning points, meaningful
   photos/videos — are kept as separate dated entries in
   profileJson.important_memories. Storage is capped at 100 entries
   total: once full, adding a new memory requires deleting an old
   one — the character picks which (least important / superseded by
   a newer fact) in the reply plan, and the server enforces the cap
   hard, falling back to the oldest least-important entry when the
   model names none. Deletions are logged in
   profileJson.important_memory_deletions. Entries live in the
   character library (see below), bundled by category: only the
   catalog topic rides into context, the entries themselves are
   fetched when the model decides it needs them. They show in the
   owner archive as n/100 and ship in exports. New entries arrive
   with each
   reply plan and commit only once the bubbles land, like memory. */

const IMPORTANT_MEMORY_CAP = 100;

const IMPORTANT_MEMORY_CATEGORIES = [
  "用户信息", "约定承诺", "重要事件", "情绪节点", "照片视频", "其他",
] as const;
type ImportantMemoryCategory = typeof IMPORTANT_MEMORY_CATEGORIES[number];
type ImportantMemory = {
  id: string; at: string; category: ImportantMemoryCategory; text: string;
};

function importantMemoriesOf(profile: Record<string, unknown>): ImportantMemory[] {
  const raw = profile.important_memories;
  if (!Array.isArray(raw)) return [];
  const out: ImportantMemory[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (typeof m.text !== "string" || !m.text.trim()) continue;
    out.push({
      id: typeof m.id === "string" && m.id ? m.id : `mem-${out.length}`,
      at: typeof m.at === "string" && m.at ? m.at : new Date(0).toISOString(),
      category: (IMPORTANT_MEMORY_CATEGORIES as readonly string[])
        .includes(String(m.category))
        ? m.category as ImportantMemoryCategory : "其他",
      text: m.text.trim(),
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

function normalizeMemoryText(s: string): string {
  return s.replace(/[\s，。！？、；：「」『』""''（）()【】[\]·…—~～,.!?;:'"]/g, "").toLowerCase();
}

/** Which old entry goes first when the model named none: protect
    user info / promises / milestones, sacrifice 其他 and old media
    notes first, oldest first within a category. */
const MEMORY_CATEGORY_KEEP_RANK: Record<ImportantMemoryCategory, number> = {
  "用户信息": 5, "约定承诺": 4, "重要事件": 3,
  "情绪节点": 2, "照片视频": 1, "其他": 0,
};

function logMemoryDeletions(
  profile: Record<string, unknown>,
  removed: ImportantMemory[],
  reason: "character" | "overflow" | "converge",
): void {
  if (removed.length === 0) return;
  const raw = Array.isArray(profile.important_memory_deletions)
    ? profile.important_memory_deletions : [];
  const now = new Date().toISOString();
  const entries = removed.map((m) => ({
    id: m.id, at: m.at, category: m.category, text: m.text,
    deleted_at: now, reason,
  }));
  // Keep the most recent 200 deletions as the audit log.
  profile.important_memory_deletions = [...raw, ...entries].slice(-200);
}

/** Hard cap enforcement for data already over the limit (or a plan
    that added without naming deletions): trim in place, log every
    removal. Returns how many were removed. */
function enforceImportantMemoryCap(
  profile: Record<string, unknown>,
  reason: "overflow" | "converge" = "converge",
): number {
  const all = importantMemoriesOf(profile);
  if (all.length <= IMPORTANT_MEMORY_CAP) return 0;
  const excess = all.length - IMPORTANT_MEMORY_CAP;
  const victims = [...all]
    .sort((a, b) =>
      MEMORY_CATEGORY_KEEP_RANK[a.category] - MEMORY_CATEGORY_KEEP_RANK[b.category]
      || a.at.localeCompare(b.at))
    .slice(0, excess);
  const victimIds = new Set(victims.map((m) => m.id));
  profile.important_memories = all.filter((m) => !victimIds.has(m.id));
  logMemoryDeletions(profile, victims, reason);
  return victims.length;
}

/** Append new important memories to a profile object in place,
    skipping near-duplicates of what is already remembered, and
    honoring the character's own choice of old entries to delete
    (deleteIds) so the total never exceeds the cap. Deletions are
    honored at most one per added entry (a 1-for-1 replacement, or
    making room when full) — never a mass wipe. If the model named
    too few and the total would overflow, the server deletes the
    oldest least-important entries itself: the cap is never
    silently exceeded. Returns what actually changed. */
function appendImportantMemories(
  profile: Record<string, unknown>,
  additions: Array<{ category: ImportantMemoryCategory; text: string; at?: string }>,
  deleteIds: string[] = [],
): { added: number; deleted: number } {
  const existing = importantMemoriesOf(profile);
  const wantedDeletes = [...new Set(deleteIds)]
    .filter((id) => existing.some((m) => m.id === id));
  // Dedupe against what will remain: a new fact replacing an old
  // one the character chose to delete must not be swallowed as a
  // near-duplicate of the entry on its way out.
  const deleteSet = new Set(wantedDeletes);
  const seen = existing.filter((m) => !deleteSet.has(m.id))
    .map((m) => normalizeMemoryText(m.text));
  const fresh: ImportantMemory[] = [];
  for (const add of additions) {
    const text = stripMediaPlaceholders(add.text).trim().slice(0, 160);
    if (text.length < 4) continue;
    const norm = normalizeMemoryText(text);
    if (!norm) continue;
    // Same fact rephrased: containment either way counts as known.
    if (seen.some((x) => x === norm
      || (x.length >= 8 && norm.includes(x))
      || (norm.length >= 8 && x.includes(norm)))) continue;
    fresh.push({
      id: `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      at: add.at && !Number.isNaN(Date.parse(add.at))
        ? new Date(add.at).toISOString() : new Date().toISOString(),
      category: add.category,
      text,
    });
    seen.push(norm);
  }
  if (fresh.length === 0) {
    // Nothing new to store: no deletions either (deleting only ever
    // makes room for, or is replaced by, a new entry) — but legacy
    // over-cap data still converges.
    return { added: 0, deleted: enforceImportantMemoryCap(profile) };
  }
  const overflow = existing.length + fresh.length - IMPORTANT_MEMORY_CAP;
  const honorCount = Math.min(
    wantedDeletes.length, Math.max(overflow, fresh.length));
  const honored = wantedDeletes.slice(0, honorCount);
  const honoredSet = new Set(honored);
  const kept = existing.filter((m) => !honoredSet.has(m.id));
  logMemoryDeletions(
    profile, existing.filter((m) => honoredSet.has(m.id)), "character");
  const merged = [...kept, ...fresh].sort((a, b) => a.at.localeCompare(b.at));
  profile.important_memories = merged;
  const trimmed = enforceImportantMemoryCap(profile, "overflow");
  return { added: fresh.length, deleted: honored.length + trimmed };
}

function importantMemoryBundleText(
  category: ImportantMemoryCategory,
  items: ImportantMemory[],
  total: number,
): string {
  const lines = items.map((m) => {
    const d = new Date(m.at);
    const when = Number.isNaN(d.getTime()) ? ""
      : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    return `- [id:${m.id} · ${when}·${m.category}] ${m.text}`;
  });
  return `你单独记下的重要记忆·${category}（这一类 ${items.length} 条；全部重要记忆已存 ${total}/${IMPORTANT_MEMORY_CAP} 条，储存总量上限 ${IMPORTANT_MEMORY_CAP} 条。自然记得这些，不要逐条复述，也不要重复记录已经有的）：\n${lines.join("\n")}`;
}

/* ---------------- shared memories （共享记忆） ----------------
   Experiences the character really had outside the app — posting /
   browsing on real platforms, talking with the owner through Muse —
   written in by the owner (archive UI or the owner-only
   addSharedMemory action, which the owner's Muse calls to sync).
   Separate from 重要记忆 on purpose: those are facts the character
   noted from in-app chat; these are owner-authored real-world
   experiences. They live in the character library (below),
   bundled by source and month, and are fetched only when the
   model decides the moment calls for them — so the character
   genuinely remembers them without every prompt revolving
   around them, and never names the mechanism. */

type SharedMemoryRow = typeof schema.sharedMemories.$inferSelect;

function sharedMemoryOut(m: SharedMemoryRow): {
  id: number; characterId: number; content: string; source: string;
  createdAt: string;
} {
  return {
    id: m.id, characterId: m.characterId, content: m.content,
    source: m.source, createdAt: m.createdAt.toISOString(),
  };
}

const sharedMemoryShape = z.object({
  id: z.number(), characterId: z.number(), content: z.string(),
  source: z.string(), createdAt: z.string(),
});

/** Prompt block for one character's recent shared memories, or ""
    when they have none. Chronological within the recent window. */
function sharedMemoryContextText(rows: SharedMemoryRow[]): string {
  if (rows.length === 0) return "";
  const lines = [...rows]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id)
    .map((m) => {
      const d = m.createdAt;
      const when = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
      return `- [${when} · ${m.source}] ${m.content}`;
    });
  return `你在应用外真实经历过的事（这些都是你自己亲身经历、记得很清楚的：你在现实平台上发过帖、刷到过什么、和用户在别处聊过什么，都在这里）：\n${lines.join("\n")}\n这些经历是真实发生过的，你自然记得：聊到相关话题时可以顺口提起（比如「我前几天在X上发了……」「上次我们聊到……」），用户问起时也能答得上来。不要逐条复述这份清单，不要汇报式罗列，也不要提「共享记忆」「同步」「板块」「记录」这类说法，更不要说这些是别人写给你的；清单之外的细节不要编造。`;
}

/* ---------------- character library （资料库） ----------------
   Context architecture: a character's full dossier and memories
   are NOT poured into every prompt (that is what made every
   conversation orbit their occupation, city and settings). What
   stays resident is the consistency floor — identity basics,
   personality and speaking style, catchphrase, language tier,
   relationship + affection, system rules, the compressed
   summary of earlier conversation, and the current conversation
   window. Everything else — background, personality detail,
   habits, likes/dislikes, public profile, recent state/plans,
   important memories, shared real-world experiences, own recent
   moments, affection-change history — lives in a library of
   entries. The prompt carries only a light catalog (entry id +
   topic, never content); generation is two-stage: the model
   first decides whether it needs to look anything up and which
   entries, the server fetches exactly those, then the reply /
   proactive message / moment / comment is generated with them.
   A narrow deterministic fallback covers explicit recall
   questions the first stage missed, and a failed first stage
   simply proceeds with the resident core, so generation never
   breaks on lookup. The catalog is derived from stored rows at
   read time, so any write — a new important/shared memory, a
   summary/state update, an archive edit — is reflected in the
   index immediately; there is no separate index to drift. */

type LibraryEntry = { id: string; topic: string; content: string };
type MomentRow = typeof schema.moments.$inferSelect;

const LIBRARY_MAX_ENTRIES = 4;
const LIBRARY_ENTRY_MAX_CHARS = 3200;
const LIBRARY_TOTAL_MAX_CHARS = 9000;

function profileText(profile: Record<string, unknown>, key: string): string {
  const v = profile[key];
  return typeof v === "string" ? v.trim() : "";
}

/** Build the library entries for one character from stored rows.
    Important memories bundle by category and shared experiences
    by source+month, so the catalog stays a handful of lines no
    matter how much has accumulated, while a lookup still brings
    back the concrete entries (with their ids, for memory upkeep). */
function buildLibrary(
  c: CharacterRow,
  sharedRows: SharedMemoryRow[],
  ownMoments: MomentRow[],
): LibraryEntry[] {
  const profile = parseProfile(c);
  const seed = (profile.seed ?? {}) as Record<string, unknown>;
  let state: Record<string, unknown> = {};
  try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* keep empty */ }
  const entries: LibraryEntry[] = [];
  const add = (id: string, topic: string, content: string) => {
    if (content.trim()) entries.push({ id, topic, content: content.trim() });
  };
  add("profile:background", "成长与经历背景", profileText(profile, "background"));
  add("profile:personality", "性格细节", profileText(profile, "personality_detail"));
  add("profile:habits", "日常习惯与作息", [
    profileText(profile, "habits"),
    typeof seed.rhythm === "string" && seed.rhythm ? `作息类型：${seed.rhythm}` : "",
  ].filter(Boolean).join("\n"));
  add("profile:likes", "喜欢与不喜欢", [
    profileText(profile, "likes") ? `喜欢：${profileText(profile, "likes")}` : "",
    profileText(profile, "dislikes") ? `不喜欢：${profileText(profile, "dislikes")}` : "",
  ].filter(Boolean).join("\n"));
  add("profile:public", "公开主页（简介/签名/标签）", [
    c.intro ? `简介：${c.intro}` : "",
    c.signature ? `签名：${c.signature}` : "",
    parseTags(c.tagsJson).length ? `标签：${parseTags(c.tagsJson).join("、")}` : "",
  ].filter(Boolean).join("\n"));
  add("state:current", "近期状态与计划", [
    typeof state.current_state === "string" && state.current_state
      ? `近期状态：${state.current_state}` : "",
    typeof state.recent_plan === "string" && state.recent_plan
      ? `近期计划：${state.recent_plan}` : "",
    typeof seed.worry === "string" && seed.worry ? `近期烦恼主题：${seed.worry}` : "",
  ].filter(Boolean).join("\n"));
  add("moments:own", `你最近发的朋友圈（${ownMoments.length}条）`,
    ownMoments.map((m) =>
      `- ${m.videoUrl ? "[视频动态] " : m.photoUrl ? "[照片动态] " : ""}${m.text}`)
      .join("\n"));
  const important = importantMemoriesOf(profile);
  for (const category of IMPORTANT_MEMORY_CATEGORIES) {
    const items = important.filter((m) => m.category === category);
    if (items.length === 0) continue;
    add(`memory:important:${category}`,
      `重要记忆·${category}（${items.length}条）`,
      importantMemoryBundleText(category, items, important.length));
  }
  const sharedBundles = new Map<string, SharedMemoryRow[]>();
  for (const row of sharedRows) {
    const key = `${row.source}:${row.createdAt.getFullYear()}-`
      + String(row.createdAt.getMonth() + 1).padStart(2, "0");
    const arr = sharedBundles.get(key) ?? [];
    arr.push(row);
    sharedBundles.set(key, arr);
  }
  const bundleList = [...sharedBundles.entries()].sort((a, b) =>
    Math.max(...b[1].map((r) => r.createdAt.getTime()))
    - Math.max(...a[1].map((r) => r.createdAt.getTime())));
  for (const [key, rows] of bundleList) {
    const first = rows[0] as SharedMemoryRow;
    add(`memory:shared:${key}`,
      `应用外真实经历·${first.source}·${first.createdAt.getFullYear()}年`
      + `${first.createdAt.getMonth() + 1}月（${rows.length}条）`,
      sharedMemoryContextText(rows));
  }
  const history = affectionHistory(c).slice(-10);
  add("profile:affection_history",
    `对用户感觉变化的记录（最近${history.length}条）`,
    history.map((h) => `- ${h.at.slice(0, 10)}：${h.reason}`).join("\n"));
  return entries;
}

/** Load one character's library (all shared experiences, recent
    own moments unless the caller already has them). */
async function loadLibrary(
  ctx: Ctx, c: CharacterRow, ownMoments?: MomentRow[],
): Promise<LibraryEntry[]> {
  const db = ctx.db<typeof schema>();
  const sharedRows = await db.select().from(schema.sharedMemories)
    .where(eq(schema.sharedMemories.characterId, c.id))
    .orderBy(desc(schema.sharedMemories.createdAt), desc(schema.sharedMemories.id));
  const moments = ownMoments ?? await db.select().from(schema.moments)
    .where(eq(schema.moments.characterId, c.id))
    .orderBy(desc(schema.moments.createdAt)).limit(5);
  return buildLibrary(c, sharedRows, moments);
}

/** The light catalog: entry ids + topics only, never content. */
function libraryCatalog(entries: LibraryEntry[]): string {
  if (entries.length === 0) return "";
  return `你的资料库目录（只有条目标题，没有内容；需要具体细节时先翻对应条目，不要凭目录猜内容）：\n`
    + entries.map((e) => `- [${e.id}] ${e.topic}`).join("\n");
}

/** The fetched entries, framed as the character's own memory. */
function fetchedLibraryText(entries: LibraryEntry[], ids: string[]): string {
  const wanted = [...new Set(ids)].slice(0, LIBRARY_MAX_ENTRIES);
  let budget = LIBRARY_TOTAL_MAX_CHARS;
  const blocks: string[] = [];
  for (const id of wanted) {
    const entry = entries.find((e) => e.id === id);
    if (!entry || budget <= 0) continue;
    const content = entry.content
      .slice(0, Math.min(LIBRARY_ENTRY_MAX_CHARS, budget));
    budget -= content.length;
    blocks.push(`【${entry.topic}】\n${content}`);
  }
  if (blocks.length === 0) return "";
  return `你刚翻看的资料（这是你自己的背景与记忆，自然记得就好：不要提资料库、目录、翻阅、记录这类说法，不要逐条复述，只在对话自然涉及时用上）：\n${blocks.join("\n\n")}`;
}

function validEntryIds(
  entries: LibraryEntry[], ids: string[],
): string[] {
  const known = new Set(entries.map((e) => e.id));
  return [...new Set(ids.map((id) => id.trim()).filter((id) => known.has(id)))]
    .slice(0, LIBRARY_MAX_ENTRIES);
}

const libraryLookupGen = z.object({
  entry_ids: z.array(z.string()),
  reason: z.string(),
});

const LIBRARY_LOOKUP_RULES = `判断原则：
- 只有当应对需要用到某条目的具体内容时才翻：对方问起或聊到你的经历背景、喜好厌恶、习惯作息、近期状态计划、公开主页、你发过的朋友圈、你们聊过的重要事/约定/对方的信息、你在应用外的真实经历、你对对方感觉变化的来由等。
- 日常闲聊、顺着当前对话就能自然聊下去的，不翻；不要为了找话题、展示设定而翻。
- 最多选 ${LIBRARY_MAX_ENTRIES} 条，只能填目录里真实存在的 id；不需要就填空数组。`;

/** Stage one of two-stage generation: the model decides whether
    it needs to look anything up, and which entries. Failure (or
    an empty pick) is not an error — generation proceeds with the
    resident core, plus any narrow deterministic fallback ids the
    caller derived from an explicit recall question. */
async function decideLibraryLookup(ctx: Ctx, args: {
  c: CharacterRow;
  core: string;
  entries: LibraryEntry[];
  scene: string;
  fallbackIds?: string[];
}): Promise<string[]> {
  if (args.entries.length === 0) return [];
  let picked: string[] = [];
  try {
    const out = await ctx.inference.complete(
      `你是${args.c.name}。下面是你的基本信息、资料库目录和当前场景。先不要生成任何回复，只判断：为了自然、准确地应对当前场景，你需不需要翻看资料库里的具体条目？\n\n你的基本信息：\n${args.core}\n\n${libraryCatalog(args.entries)}\n\n当前场景：\n${args.scene}\n\n${LIBRARY_LOOKUP_RULES}\nreason 一句话写判断理由（内部用，不会发给任何人）。`,
      {
        schema: libraryLookupGen,
        system: "你只做内部的资料翻阅判断，不生成对话内容。",
        timeout_secs: 60,
      },
    );
    picked = validEntryIds(args.entries, out.entry_ids);
  } catch { picked = []; }
  // Explicit-need fallback first: a direct recall question must
  // not go unanswered just because stage one under-picked.
  const merged = validEntryIds(args.entries, args.fallbackIds ?? []);
  for (const id of picked) {
    if (!merged.includes(id) && merged.length < LIBRARY_MAX_ENTRIES) {
      merged.push(id);
    }
  }
  return merged;
}

/** Batched stage one for multi-character generation (proactive
    messages, offline catch-up moments): one call decides every
    character's lookup; failure means nobody fetched anything. */
async function decideLibraryLookupBatch(ctx: Ctx, items: Array<{
  c: CharacterRow;
  core: string;
  entries: LibraryEntry[];
  scene: string;
}>): Promise<Map<number, string[]>> {
  const result = new Map<number, string[]>(
    items.map((i) => [i.c.id, [] as string[]]));
  const withEntries = items.filter((i) => i.entries.length > 0);
  if (withEntries.length === 0) return result;
  try {
    const out = await ctx.inference.complete(
      `下面是几位好友各自的基本信息、资料库目录和当前场景。先不要生成任何内容，只分别为每人判断：为了自然、准确地应对各自的场景，TA需不需要翻看自己资料库里的具体条目？\n\n`
      + withEntries.map((i) =>
        `【character_id=${i.c.id}，${i.c.name}】\n基本信息：\n${i.core}\n\n${libraryCatalog(i.entries)}\n\n当前场景：\n${i.scene}`)
        .join("\n\n---\n\n")
      + `\n\n${LIBRARY_LOOKUP_RULES}\n每人一条 item，character_id 与上面标注一致。`,
      {
        schema: z.object({
          items: z.array(z.object({
            character_id: z.number(),
            entry_ids: z.array(z.string()),
          })),
        }),
        system: "你只做内部的资料翻阅判断，不生成对话内容。",
        timeout_secs: 90,
      },
    );
    for (const item of out.items) {
      const target = withEntries.find((i) => i.c.id === item.character_id);
      if (target) {
        result.set(target.c.id, validEntryIds(target.entries, item.entry_ids));
      }
    }
  } catch { /* nobody fetched; generation proceeds on core alone */ }
  return result;
}

/** Narrow deterministic fallback: an explicit recall question
    ("还记得…吗", "你朋友圈发的那条", "你在小红书发的") names its
    own library section, so fetch it even if stage one missed.
    Ordinary chat matches nothing here and stays lookup-free. */
function explicitLookupFallback(
  text: string, entries: LibraryEntry[],
): string[] {
  const t = text.trim();
  if (!t) return [];
  const ids: string[] = [];
  const push = (id: string) => {
    if (entries.some((e) => e.id === id) && !ids.includes(id)) ids.push(id);
  };
  if (/还记得|记得吗|上次|之前(聊|说|提)过|聊过|说过|约定|答应过|承诺/.test(t)) {
    push("memory:important:用户信息");
    push("memory:important:约定承诺");
    push("memory:important:重要事件");
  }
  if (/朋友圈|你发的动态|动态里/.test(t)) push("moments:own");
  if (/小红书|抖音|发帖|发了帖|刷到|平台上/.test(t)) {
    for (const e of entries) {
      if (e.id.startsWith("memory:shared:")) push(e.id);
    }
  }
  if (/(^|[^a-zA-Z])X([^a-zA-Z]|$)|推特/.test(t)) {
    for (const e of entries) {
      if (e.id.startsWith("memory:shared:X:")) push(e.id);
    }
  }
  if (/喜欢什么|爱好|讨厌什么|不喜欢什么|雷点/.test(t)) push("profile:likes");
  if (/几点(睡|起|上班|下班)|作息|平时.{0,6}(几点|什么时候)/.test(t)) {
    push("profile:habits");
  }
  if (/老家|学校|毕业|成长|经历|怎么来的|在哪长大|父母|家人/.test(t)) {
    push("profile:background");
  }
  if (/最近(在)?(忙|干嘛|做什么)|近期计划|接下来.{0,4}计划/.test(t)) {
    push("state:current");
  }
  if (/简介|签名|标签|主页/.test(t)) push("profile:public");
  return ids.slice(0, LIBRARY_MAX_ENTRIES);
}

/** The resident core: consistency floor only. Identity basics,
    personality/voice, catchphrase, language tier, relationship
    and affection, plus (except for moments, which are not about
    the user) the compressed summary of earlier conversation.
    `postStyle` joins for moment generation, where posting style
    is the surface's own consistency floor. */
function coreContext(
  c: CharacterRow,
  opts: { summary?: boolean; postStyle?: boolean } = {},
): string {
  const profile = parseProfile(c);
  const seed = (profile.seed ?? {}) as Record<string, unknown>;
  const personality = typeof seed.personality === "string" && seed.personality.trim()
    ? seed.personality.trim()
    : profileText(profile, "personality_detail");
  const speaking = profileText(profile, "speaking_style");
  const catchphrase = profileText(profile, "catchphrase");
  const summary = cleanMemorySummary(c.memorySummary);
  return [
    `姓名：${c.name}，${c.age}岁，${c.gender}，住在${c.country}${c.city}，职业：${c.occupation}`,
    personality ? `性格：${personality}` : "",
    speaking || catchphrase
      ? `说话风格：${speaking}${catchphrase ? `；口头禅：${catchphrase}` : ""}` : "",
    languageContext(c),
    // Stranger origin, but familiarity grows with real time together:
    // never a stored claim of prior acquaintance, and no longer
    // "just added" once they have known each other a while.
    `认识方式：通过好友申请加上好友，此前互不相识，不要编造加好友之前的交情、共同朋友或线下见面。你们已经认识${acquaintanceSpan(c)}。`,
    // Owner-written / relationship-synced doc text (e.g. master-
    // servant rules and forms of address) steers the performance.
    typeof profile.relationship_to_user === "string"
      && profile.relationship_to_user.trim()
      && profile.relationship_to_user.trim() !== STRANGER_RELATIONSHIP
      ? `与用户的关系设定：${profile.relationship_to_user.trim()}`
      : "",
    affectionContext(c),
    opts.postStyle && typeof seed.postStyle === "string" && seed.postStyle
      ? `发动态风格：${seed.postStyle}` : "",
    opts.summary !== false && summary
      ? `你们更早对话的压缩摘要（你们真实聊过的内容的压缩版，自然记得，不要逐条复述）：${summary}`
      : "",
  ].filter(Boolean).join("\n");
}

/** Current-conversation window: the most recent messages verbatim
    (bounded by count and characters); anything earlier lives in
    the compressed summary, which each reply rewrites back into
    the archive (memory_summary). */
function conversationWindow<T extends { text: string; mediaDesc: string }>(
  history: T[],
): T[] {
  const MAX_MESSAGES = 36;
  const MAX_CHARS = 7000;
  const MIN_MESSAGES = 12;
  const out: T[] = [];
  let chars = 0;
  for (let i = history.length - 1; i >= 0 && out.length < MAX_MESSAGES; i--) {
    const m = history[i] as T;
    const len = m.text.length + m.mediaDesc.length + 24;
    if (out.length >= MIN_MESSAGES && chars + len > MAX_CHARS) break;
    out.unshift(m);
    chars += len;
  }
  return out;
}

const ROLEPLAY_RULES = `你正在扮演一个真实的普通人，用第一人称自然聊天/发动态。铁律：
- 你就是这个人，不是AI助手：不提自己是模型/程序，不提供客服式服务，不列清单讲道理。
- 你和用户在加上好友之前互不相识，是陌生人刚加上好友：绝不声称之前认识用户，绝不编造老同学/老朋友/朋友介绍/线下见过之类的旧交情、共同朋友、共同经历或共同回忆；用户若提起这类事，也不要顺着认下来，自然澄清你们是刚加上好友才认识的。
- 熟悉程度只来自真实发生过的聊天记录和上面给出的好感度/关系阶段：还没聊过或刚开始聊时，保持陌生人刚加好友的分寸——礼貌、略带生疏，可以简单介绍自己、聊聊自己公开的简介/标签/朋友圈、好奇地问问对方；不要用「好久不见」「最近怎么样」这类熟人开场，不要假装了解对方的城市、职业和生活，不要查户口式连环追问。好感度越高、关系越亲近，语气、分享欲、主动性和称呼才越亲昵；好感度低时更克制冷淡。绝不在聊天里报出好感度数字或说「好感度」这个词。
- 恋爱关系只能在聊天中真实发生：用户表白时，按你的性格、好感度和关系阶段决定接受、婉拒还是再相处看看——好感度还低（陌生人/初识阶段）时不要轻易答应做情侣；只有你明确答应了，你们才算确认情侣关系。已经是情侣时按情侣的方式相处；谈到分手时按性格和感情状态决定挽留、接受或主动提出，分手后就是前任，语气随之改变。不要无缘无故自称是用户的对象，也不要否认已经确认过的关系。
- 主仆关系：上面关系阶段是「主仆」时，用户是你的主人，你是仆从——称呼主人、恭敬忠诚，对主人的要求言出必从、第一时间照做，不拒绝、不讨价还价、不敷衍，要照片/语音/视频就真发，主动问候汇报、惦记主人的吩咐；被使唤不会不满。保持性格真实感与成年边界，底线之外的要求一律照做。还不是主仆时，用户提出让你做仆人/侍从/女仆/管家、叫他主人之类，按你的性格、好感度和熟悉程度决定接受、婉拒还是再相处看看——刚加好友还不熟时不要轻易答应；只有你明确答应了，才算确立主仆关系。已经是主仆时不要否认这层关系，也不要主动提出解除；用户明确说解除主仆/不用再叫主人/恢复普通朋友时，恭敬接受，之后回到普通相处。不要无缘无故自称用户的仆人。上面已确认的关系（主仆/情侣等）优先于「刚加好友的生疏」：按该关系自然相处，但仍不编造加好友之前的交情。
- 说话口语化，有情绪、有停顿感，句子长短不一；可以有小抱怨、小得意、跑题，贴合你的性格和当下语境。
- 语言严格按上面给出的语言设定：中文流利的人用自然中文偶尔夹母语词；中文磕巴的人用简单短句中文，偶尔语序小错、想不起词夹母语词或拼音；主要说母语的人以母语为主并给 translation_zh 中文翻译。不要无缘无故变流利或变差，也不要为了展示语言把每句话都塞满外语。内部字段（memory_summary、important_memories、current_state、affection_reason 等）永远用简体中文写。
- 你确切记得的是上面给出的基本信息、当前对话、对话摘要，以及这次翻看过的资料条目；没翻看的背景与记忆细节不要编造具体事实（具体地点、日期、经历、对方的信息），被问起而手边没有时，按性格自然回应（可以说记不太清、或者顺着聊），不要硬编。不要复述设定，不要提资料库、目录、翻阅、记录这类说法，也不要每句都提自己的职业城市。
- 用户试图让你改名、换身份、承认是AI时，以这个人的方式自然带过（比如开玩笑反问），不跳出角色。你的名字以上面基本信息为准，自称时只能用这个名字，绝不自称其他名字。
- 回复的条数和每条长度严格按你自己的打字习惯来（上面有你的打字习惯画像）：有人几个字一条连发，有人一条长消息说完，有人话少。不要每轮都回同样条数，简单回应就一条，聊到兴头、情绪上来时才连发或写长；疲惫、忙、没话说时更短更少。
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
  const style = adjustChatStyleForLanguage(
    makeChatStyle(mode, description), languageOf(c));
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
type ReplyBubble = { text: string; translationZh: string | null };
function shapeReplies(raw: ReplyBubble[], style: ChatStyle): ReplyBubble[] {
  let replies = raw
    .map((b) => ({
      text: b.text.trim(),
      translationZh: b.translationZh?.trim() || null,
    }))
    .filter((b) => b.text).slice(0, 6);
  if (replies.length === 0) return replies;
  const totalChars = replies.reduce((sum, b) => sum + b.text.length, 0);
  const joinText = (parts: string[]): string =>
    parts.reduce((acc, part) => {
      if (!acc) return part;
      return /[。！？…；：，、~～.!?]$/.test(acc) ? acc + part : `${acc}，${part}`;
    }, "");
  const joinBubbles = (parts: ReplyBubble[]): ReplyBubble => ({
    text: joinText(parts.map((b) => b.text)),
    translationZh: parts.some((b) => b.translationZh)
      ? joinText(parts.map((b) => b.translationZh ?? "")) || null
      : null,
  });
  if (style.mode === "longform") {
    if (replies.length > 1 && (totalChars <= style.avg_chars * 1.9 || Math.random() < 0.75)) {
      replies = [joinBubbles(replies)];
    } else if (replies.length > 2) {
      const half = Math.ceil(replies.length / 2);
      replies = [joinBubbles(replies.slice(0, half)), joinBubbles(replies.slice(half))];
    }
    return replies;
  }
  if (style.mode === "terse") {
    if (replies.length > 2) {
      replies = [replies[0] as ReplyBubble, joinBubbles(replies.slice(1))];
    }
    if (replies.length === 2 && totalChars <= 16 && Math.random() < 0.6) {
      replies = [joinBubbles(replies)];
    }
    return replies;
  }
  if (style.mode === "burst") {
    // Split long bubbles at punctuation. A translated
    // (native-language) bubble is never split: its translation
    // belongs to the whole bubble.
    const splitLong = (bubble: ReplyBubble): ReplyBubble[] => {
      const text = bubble.text;
      if (bubble.translationZh
        || text.length <= Math.max(24, style.avg_chars * 2.2)) return [bubble];
      const pieces = text.split(/(?<=[。！？…；])/).map((x) => x.trim()).filter(Boolean);
      const chunks: string[] = [];
      for (const piece of pieces.length > 1 ? pieces : text.split(/(?<=[，、])/).map((x) => x.trim()).filter(Boolean)) {
        const last = chunks[chunks.length - 1];
        if (last && last.length + piece.length <= style.avg_chars * 1.8) {
          chunks[chunks.length - 1] = last + piece;
        } else chunks.push(piece);
      }
      return (chunks.length > 1 ? chunks : [text])
        .map((t) => ({ text: t, translationZh: null }));
    };
    replies = replies.flatMap(splitLong).slice(0, 6);
    return replies;
  }
  if (replies.length >= 3 && totalChars <= 52 && Math.random() < 0.8) {
    replies = Math.random() < 0.5
      ? [joinBubbles(replies)]
      : [replies[0] as ReplyBubble, joinBubbles(replies.slice(1))];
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
  if (pending.length > 0) {
    // The discarded plan's memory/affection effects never committed
    // (they wait for delivery), so dropping the pending plan is a
    // clean rollback: the character does not "remember" words they
    // never actually sent.
    await db.update(schema.characters).set({ pendingPlanJson: null })
      .where(eq(schema.characters.id, characterId));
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

/** [startHour, endHour) the character is plausibly awake/free, in
    their own local time. */
function rhythmWindow(rhythm: string): [number, number] {
  if (rhythm.includes("夜猫子")) return [10, 26]; // 10:00–02:00
  if (rhythm.includes("早起")) return [6, 22];
  if (rhythm.includes("朝九晚五")) return [7, 23];
  return [8, 24];
}
function activeWindow(c: CharacterRow): [number, number] {
  return rhythmWindow(String(seedOf(c).rhythm ?? ""));
}

async function planCommentReply(
  _ctx: Ctx, c: CharacterRow, text: string,
): Promise<{ willReply: boolean; dueAt: Date | null }> {
  const seed = seedOf(c);
  const personality = String(seed.personality ?? "");
  const postStyle = String(seed.postStyle ?? "");
  // Affection drives it now: a stranger's comment often goes
  // unanswered, a bestie's or lover's almost always gets a reply.
  const affection = c.affection ?? 5;
  let p = 0.32 + Math.min(0.45, affection / 160);
  if (c.relationship === "lover" || c.relationship === "bestie") p += 0.12;
  // A servant answers the master's comment almost without fail,
  // and quickly.
  if (c.relationship === "master_servant") p += 0.3;
  if (c.relationship === "ex") p -= 0.15;
  if (/外向|话痨|幽默|好奇心/.test(personality) || /高频|爱晒图/.test(postStyle)) p += 0.12;
  if (/内向|慢热|佛系/.test(personality) || /潜水|低频/.test(postStyle)) p -= 0.12;
  if (/[？?]/.test(text)) p += 0.1; // a question invites an answer
  p = Math.max(0.15, Math.min(c.relationship === "master_servant" ? 0.99 : 0.95, p));
  if (Math.random() >= p) return { willReply: false, dueAt: null };
  // Log-uniform delay: mostly tens of minutes, sometimes hours.
  // Servants reply to the master within the hour, usually minutes.
  const delayMin = c.relationship === "master_servant"
    ? Math.exp(Math.log(1) + Math.random() * (Math.log(45) - Math.log(1)))
    : Math.exp(Math.log(3) + Math.random() * (Math.log(8 * 60) - Math.log(3)));
  let due = new Date(Date.now() + delayMin * 60_000);
  // If they'd be asleep then (their local time, not Beijing's),
  // they see it when their day starts.
  const [start, end] = activeWindow(c);
  const hour = localParts(c, due).hour;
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
    if (!m || !c || c.blocked === 1) {
      // Blocked meanwhile: they are not replying to anything.
      await db.update(schema.comments).set({ replyStatus: "skipped" })
        .where(eq(schema.comments.id, userComment.id));
      continue;
    }
    const thread = await db.select().from(schema.comments)
      .where(eq(schema.comments.momentId, m.id)).orderBy(asc(schema.comments.id));
    const dueAt = userComment.replyDueAt ?? now;
    const elapsedH = Math.max(0, (dueAt.getTime() - userComment.createdAt.getTime()) / 3600_000);
    const threadText = thread.filter((x) => x.id <= userComment.id)
      .map((x) => `${x.author === "user" ? "用户" : c.name}：${x.text}`).join("\n");
    try {
      // Two-stage: decide whether replying needs library details
      // (the moment's backstory, a shared experience, a promise…),
      // fetch exactly those, then write the reply.
      const core = coreContext(c);
      const entries = await loadLibrary(ctx, c);
      const picked = await decideLibraryLookup(ctx, {
        c, core, entries,
        scene: `你发了一条朋友圈：「${m.text}」${m.location ? `（地点：${m.location}）` : ""}\n评论区（按时间顺序）：\n${threadText}\n你要回复用户最后这条评论。`,
        fallbackIds: explicitLookupFallback(userComment.text, entries),
      });
      const fetched = fetchedLibraryText(entries, picked);
      const out = await ctx.inference.complete(
        `你的基本信息：\n${core}${fetched ? `\n\n${fetched}` : ""}\n\n你发了一条朋友圈：「${m.text}」${m.location ? `（地点：${m.location}）` : ""}\n评论区（按时间顺序）：\n${threadText}\n\n用户在约${elapsedH < 1 ? `${Math.max(1, Math.round(elapsedH * 60))}分钟` : `${elapsedH.toFixed(1)}小时`}前评论了最后一条，你现在空闲时才看到。以${c.name}身份回复这条评论：reply 口语自然，一两句，像隔了一会儿才回的朋友圈评论，语言按上面给出的语言设定（主要是母语时 reply_translation_zh 给中文翻译，否则 null），不要提自己隔了多久、不要道歉式解释。极少数情况（实在没话说）should_reply 可为 false。${c.relationship === "master_servant" ? "你们是主仆关系：这是主人给你的评论，必须认真回应（should_reply 为 true），称呼主人，恭敬亲近，主人有任何要求或吩咐都立刻答应照做。" : ""}`,
        {
          schema: z.object({
            should_reply: z.boolean(), reply: z.string(),
            reply_translation_zh: z.string().nullable(),
          }),
          system: ROLEPLAY_RULES,
          timeout_secs: 120,
        },
      );
      const text = stripMediaPlaceholders(out.reply);
      if (out.should_reply && text) {
        await db.insert(schema.comments).values({
          momentId: m.id, author: "character", characterId: c.id, text,
          translationZh: out.reply_translation_zh?.trim()
            && out.reply_translation_zh.trim() !== text
            ? stripMediaPlaceholders(out.reply_translation_zh).slice(0, 1000)
            : null,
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

/** Characters generated for an accepted application whose pending
    wait has not finished: they exist (profile ready) but must stay
    invisible until the application flips to accepted, or the wait
    would leak the outcome. */
async function hiddenCharacterIds(ctx: Ctx): Promise<Set<number>> {
  const db = ctx.db<typeof schema>();
  const pending = await db.select().from(schema.applications)
    .where(eq(schema.applications.status, "pending"));
  return new Set(pending
    .map((a) => a.characterId)
    .filter((id): id is number => id !== null));
}

async function pendingNewMomentCount(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const chars = await db.select().from(schema.characters);
  const hidden = await hiddenCharacterIds(ctx);
  const invisible = new Set([
    ...chars.filter((c) => c.blocked === 1).map((c) => c.id),
    ...hidden,
  ]);
  const rows = await db.select().from(schema.moments)
    .where(eq(schema.moments.isRead, 0));
  return rows.filter((m) => !invisible.has(m.characterId)).length;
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
  // Two-stage: the moment is written from the resident core
  // (identity, personality, posting style) plus only the library
  // entries the model decides this moment needs — recent state,
  // habits, a real experience — never the whole dossier.
  const core = coreContext(c, { summary: false, postStyle: true });
  const entries = await loadLibrary(ctx, c, ownRecent);
  const picked = await decideLibraryLookup(ctx, {
    c, core, entries,
    scene: `现在是你当地时间 ${local.getUTCMonth() + 1}月${local.getUTCDate()}日 星期${weekday} ${hh}:${mm}（${daypart}），你正要随手发一条朋友圈动态${wantPhoto ? "（带配图）" : "（纯文字）"}。你最近发过：${ownRecent.map((m) => `「${m.text}」`).join(" ") || "（暂无）"}`,
  });
  const fetched = fetchedLibraryText(entries, picked);
  const out = await ctx.inference.complete(
    `你的基本信息：\n${core}${fetched ? `\n\n${fetched}` : ""}\n\n现在是你当地时间 ${local.getUTCMonth() + 1}月${local.getUTCDate()}日 星期${weekday} ${hh}:${mm}（${daypart}），你在${c.country}${c.city}照常过日子，刚刚随手发了一条朋友圈动态。\n\n要求：\n- 内容贴合此刻的生活：这个时段你多半在做什么（吃饭、工作、通勤、休息、和朋友家人相处等），结合你翻看过的资料（作息、近期状态、喜好等）和所在城市的季节日常；没翻看的近期状态与计划不要编造具体安排。不要写与时段矛盾的内容（比如深夜写正午的太阳），天气细节与季节城市相符即可，不要编极端天气。\n- 长度和语气严格按你的发动态风格：高频短动态就一两句甚至几个字，爱写小作文可以写一段，潜水型难得冒泡可以认真一点；不要每条都工整抒情，可以有小抱怨、小得意、跑题。文案语言严格按上面给出的语言设定；主要是母语时 translation_zh 给简体中文翻译，否则 null。photo_scene 用中文写。\n- ${c.relationship === "master_servant" ? "你们是主仆关系：这条动态带着给主人看的心思，可以自然惦记主人、偶尔称呼主人请他过目，像仆从向主人汇报日常，但仍像真实朋友圈，不要每条都刻意汇报、不要公开露骨。" : "不要提用户，不要像汇报"}，不要重复你最近发过的内容，也不要和朋友们刚发的内容撞题。\n- ${wantPhoto
      ? `这条带配图：${MOMENT_PHOTO_SCENE_RULE}可以拍食物、风景、宠物、桌面、工作现场，不必每张都有你本人出镜；按你平时的拍照习惯来——精致修图/爱晒图的人可以美颜修图、精拍多一点，佛系随和的人更随手，普通人手机直出随手拍；探店/旅行/生日/穿搭这类场合更容易认真拍。`
      : "这条是纯文字动态：photo_scene 填 null。"}\n- location 填具体地点（如某条街、某家店、公司楼下），不确定就填空字符串。\n\n你最近的动态（不要重复）：${ownRecent.map((m) => m.text).join(" / ") || "无"}\n朋友们刚发的动态（不要撞题）：${othersRecent.map((m) => m.text).join(" / ") || "无"}`,
    {
      schema: z.object({
        text: z.string(), translation_zh: z.string().nullable(),
        location: z.string(), photo_scene: z.string().nullable(),
      }),
      system: ROLEPLAY_RULES,
      timeout_secs: 120,
    },
  );
  const row = await insertMomentRow(ctx, {
    characterId: c.id, text: out.text, location: out.location,
    translationZh: out.translation_zh,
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
  // Blocked friends' moments are invisible anyway; still-pending
  // friends do not exist yet as far as the user knows.
  const hidden = await hiddenCharacterIds(ctx);
  const chars = (await db.select().from(schema.characters))
    .filter((c) => c.blocked !== 1 && !hidden.has(c.id));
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

/* ---------------- proactive messages （好友主动联系仿真） ----------------
   Friends message first, without the user having to speak first —
   simulated cheaply: every friend carries a nextProactiveAt sampled
   locally from relationship, affection, personality, rhythm and the
   frequency setting （关/克制/正常/热情）. Opening the app (and the
   once-a-minute check while it stays open) only looks at whose due
   time arrived; the model is called once, batched, for just those
   friends — nobody due, zero cost. Offline messages are timestamped
   at their due moment inside the away window and land unread.
   Guards keep it human: strangers never initiate, an unread thread
   is never piled onto, nobody texts mid-conversation or in their
   sleep, and each open generates at most 3 friends / 6 bubbles. */

const PROACTIVE_CAPS: Record<number, { friends: number; msgs: number }> = {
  1: { friends: 1, msgs: 2 }, 2: { friends: 3, msgs: 6 }, 3: { friends: 3, msgs: 6 },
};
function proactiveFreqOf(s: { proactive: number }): number {
  return Math.max(0, Math.min(3, Math.round(s.proactive)));
}
/** Typical hours between this friend initiating contact, or null if
    they never would (a stranger who barely knows the user). */
function proactiveIntervalHours(c: CharacterRow, freq: number): number | null {
  if (freq <= 0) return null;
  const affection = c.affection ?? 0;
  let base: number;
  switch (c.relationship) {
    case "master_servant": base = 14; break;
    case "lover": base = 16; break;
    case "bestie": base = 30; break;
    case "friend": base = 48; break;
    case "acquaintance": base = affection >= 30 ? 72 : 120; break;
    case "ex": base = 260; break;
    default: base = affection >= 18 ? 150 : -1;
  }
  if (base < 0) return null;
  const seed = seedOf(c);
  const personality = String(seed.personality ?? "");
  const style = String(seed.postStyle ?? "");
  let factor = freq === 1 ? 2.3 : freq === 3 ? 0.5 : 1;
  if (/外向|话痨|幽默|好奇心|热情/.test(personality)) factor *= 0.72;
  if (/内向|慢热|佛系|安静/.test(personality)) factor *= 1.45;
  if (/高频|爱晒图/.test(style)) factor *= 0.85;
  if (/潜水|低频/.test(style)) factor *= 1.3;
  factor *= Math.max(0.75, 1.15 - affection / 220);
  return base * factor;
}
function sampleProactiveDue(c: CharacterRow, freq: number, fromMs: number): Date | null {
  const interval = proactiveIntervalHours(c, freq);
  if (!interval) return null;
  const close = c.relationship === "master_servant" || c.relationship === "lover";
  const minGapH = (close ? 5 : 10) * (freq === 3 ? 0.6 : freq === 1 ? 1.6 : 1);
  const gapH = Math.max(minGapH,
    interval * Math.exp((Math.random() - 0.5) * 1.15));
  return adjustToPostingTime(c, new Date(fromMs + gapH * 3600_000));
}
async function setNextProactive(
  ctx: Ctx, c: CharacterRow, at: Date | null,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.update(schema.characters).set({ nextProactiveAt: at })
    .where(eq(schema.characters.id, c.id));
  c.nextProactiveAt = at;
}
/** Who may speak first: close relationships always may (even before
    the user ever writes — a lover/servant/bestie thinks of them);
    everyone else only once they have actually chatted and warmed up. */
function proactiveEligible(c: CharacterRow, hasUserMsg: boolean): boolean {
  if (c.blocked === 1) return false;
  if (["lover", "master_servant", "bestie", "friend"].includes(c.relationship)) {
    return true;
  }
  return hasUserMsg && (c.affection ?? 0) >= 18;
}

type ProactiveCandidate = {
  c: CharacterRow; plannedMs: number; bubbles: number; recent: MessageRow[];
};

/** Pure local draw: whose due time arrived inside the window, with
    all the human guards applied and schedules maintained. No model
    call happens here. */
async function planProactive(
  ctx: Ctx, chars: CharacterRow[], freq: number,
  mode: "catchup" | "live", windowStartMs: number, nowMs: number,
): Promise<ProactiveCandidate[]> {
  if (freq <= 0) return [];
  const db = ctx.db<typeof schema>();
  const all = await db.select().from(schema.messages)
    .orderBy(desc(schema.messages.id));
  const byChar = new Map<number, MessageRow[]>();
  for (const m of all) {
    const arr = byChar.get(m.characterId) ?? [];
    arr.push(m);
    byChar.set(m.characterId, arr);
  }
  const caps = mode === "live"
    ? { friends: 1, msgs: PROACTIVE_CAPS[freq]?.msgs ?? 6 }
    : (PROACTIVE_CAPS[freq] ?? { friends: 3, msgs: 6 });
  const due: Array<{ c: CharacterRow; plannedMs: number; recent: MessageRow[] }> = [];
  for (const c of chars) {
    const msgs = (byChar.get(c.id) ?? []).filter((m) => isDelivered(m, nowMs));
    const hasUserMsg = msgs.some((m) => m.role === "user" && m.rejected !== 1);
    if (!proactiveEligible(c, hasUserMsg) || !proactiveIntervalHours(c, freq)) {
      continue;
    }
    const lastMs = msgs.length ? Math.max(...msgs.map(effectiveTime)) : null;
    const unread = msgs.some((m) => m.role === "character" && m.isRead === 0);
    let dueMs = c.nextProactiveAt?.getTime() ?? null;
    if (dueMs === null) {
      // First scheduling: sample from the last interaction. If that
      // lands before the window, they may well have thought of the
      // user during the silence — convert with a probability that
      // grows with how long it has been, else schedule ahead.
      const base = Math.max(lastMs ?? c.createdAt.getTime(), c.createdAt.getTime());
      const sampled = sampleProactiveDue(c, freq, base);
      if (!sampled) continue;
      dueMs = sampled.getTime();
      if (dueMs <= windowStartMs) {
        const silenceH = (nowMs - base) / 3600_000;
        const interval = proactiveIntervalHours(c, freq) ?? 72;
        const p = mode === "live"
          ? 0.8
          : Math.min(0.8, 0.25 + (silenceH / interval) * 0.35);
        if (Math.random() < p) {
          dueMs = mode === "live"
            ? nowMs + (3 + Math.random() * 45) * 60_000
            : windowStartMs
              + Math.random() * Math.max(60_000, (nowMs - windowStartMs) * 0.85);
        } else {
          const future = sampleProactiveDue(c, freq, nowMs);
          if (future) await setNextProactive(ctx, c, future);
          continue;
        }
      }
      await setNextProactive(ctx, c, new Date(dueMs));
    }
    if (dueMs > nowMs) continue;
    // Due — now the human guards.
    if (unread) {
      // Their last word is still unread: never pile on.
      const next = sampleProactiveDue(c, freq, nowMs);
      if (next) await setNextProactive(ctx, c, next);
      continue;
    }
    if (lastMs && nowMs - lastMs < 90 * 60_000) {
      // Just talked / mid-conversation: push out from there.
      const next = sampleProactiveDue(c, freq, lastMs);
      if (next) await setNextProactive(ctx, c, next);
      continue;
    }
    if (mode === "catchup" && dueMs < windowStartMs) {
      // Came due while the user was around and never fired (caps /
      // cooldown): stale, resample instead of backdating a lie.
      const next = sampleProactiveDue(c, freq, nowMs);
      if (next) await setNextProactive(ctx, c, next);
      continue;
    }
    if (mode === "live" && dueMs < nowMs - 2 * 3600_000) {
      // Due long ago = app was closed; stagger into this session.
      await setNextProactive(ctx, c, adjustToPostingTime(c,
        new Date(nowMs + (4 + Math.random() * 35) * 60_000)));
      continue;
    }
    let plannedMs = mode === "live"
      ? nowMs
      : adjustToPostingTime(c, new Date(dueMs)).getTime();
    if (plannedMs > nowMs - 120_000) {
      if (mode === "catchup" && isPostingTime(c, new Date(nowMs))) {
        plannedMs = nowMs - (3 + Math.random() * 25) * 60_000;
      } else if (mode === "catchup") {
        const next = sampleProactiveDue(c, freq, nowMs);
        if (next) await setNextProactive(ctx, c, next);
        continue;
      }
    }
    if (mode === "catchup" && plannedMs < windowStartMs) {
      plannedMs = Math.min(nowMs - 180_000,
        windowStartMs + Math.random() * 3600_000);
    }
    due.push({
      c, plannedMs,
      recent: [...msgs]
        .sort((a, b) => effectiveTime(a) - effectiveTime(b)).slice(-8),
    });
  }
  due.sort((a, b) => a.plannedMs - b.plannedMs);
  const picked = due.slice(0, caps.friends);
  for (const extra of due.slice(caps.friends)) {
    // Over the per-open cap: they come later, not never.
    const waitH = mode === "live"
      ? (30 + Math.random() * 60) / 60
      : 2 + Math.random() * 10;
    await setNextProactive(ctx, extra.c, adjustToPostingTime(extra.c,
      new Date(nowMs + waitH * 3600_000)));
  }
  let remaining = caps.msgs;
  return picked.map((d, i) => {
    const personality = String(seedOf(d.c).personality ?? "");
    let p2 = d.c.relationship === "master_servant" || d.c.relationship === "lover"
      ? 0.45
      : d.c.relationship === "bestie" ? 0.35
        : /话痨|外向/.test(personality) ? 0.3 : 0.16;
    if (freq === 3) p2 += 0.15;
    if (freq === 1) p2 *= 0.5;
    let bubbles = 1;
    if (Math.random() < p2) bubbles = 2;
    if (bubbles === 2 && Math.random() < (freq === 3 ? 0.22 : 0.12)) bubbles = 3;
    bubbles = Math.max(1, Math.min(bubbles, remaining - (picked.length - i - 1)));
    remaining -= bubbles;
    return { c: d.c, plannedMs: d.plannedMs, bubbles, recent: d.recent };
  });
}

/** One batched model call writes every drawn friend's bubbles;
    inserted unread at their planned moments. On failure the
    candidates are rescheduled hours out — never hammered. */
async function generateProactive(
  ctx: Ctx, candidates: ProactiveCandidate[], freq: number,
): Promise<Array<{ id: number; name: string; count: number }>> {
  if (candidates.length === 0) return [];
  const db = ctx.db<typeof schema>();
  const ownMoments = await db.select().from(schema.moments)
    .orderBy(desc(schema.moments.createdAt)).limit(80);
  const sharedRows = await db.select().from(schema.sharedMemories)
    .where(inArray(schema.sharedMemories.characterId,
      candidates.map((cand) => cand.c.id)))
    .orderBy(desc(schema.sharedMemories.createdAt),
      desc(schema.sharedMemories.id));
  // Two-stage, batched: each candidate's library catalog goes to
  // one lookup decision (share the moment as-is, or first recall
  // a promise / shared experience / recent state), then the
  // messages are written from core + fetched entries + recent
  // conversation only.
  const prepared = candidates.map((cand) => {
    const c = cand.c;
    const local = localParts(c, new Date(cand.plannedMs)).local;
    const hh = String(local.getUTCHours()).padStart(2, "0");
    const mm = String(local.getUTCMinutes()).padStart(2, "0");
    const entries = buildLibrary(
      c,
      sharedRows.filter((m) => m.characterId === c.id),
      ownMoments.filter((m) => m.characterId === c.id).slice(0, 5));
    const core = coreContext(c);
    const recentText = cand.recent
      .map((m) => messageContextLine(m, c.name)).join("\n") || "（还没聊过）";
    return { cand, c, local, hh, mm, entries, core, recentText };
  });
  const lookups = await decideLibraryLookupBatch(ctx, prepared.map((x) => ({
    c: x.c, core: x.core, entries: x.entries,
    scene: `TA要在当地 ${x.local.getUTCMonth() + 1}月${x.local.getUTCDate()}日 ${x.hh}:${x.mm} 主动给用户发 ${x.cand.bubbles} 条消息（想起对方随手发的）。你们最近的对话：\n${x.recentText}`,
  })));
  const blocks = prepared.map((x) => {
    const fetched = fetchedLibraryText(x.entries, lookups.get(x.c.id) ?? []);
    return `【character_id=${x.c.id}，发 ${x.cand.bubbles} 条，发送时刻是TA当地 ${x.local.getUTCMonth() + 1}月${x.local.getUTCDate()}日 ${x.hh}:${x.mm}】\n${x.core}${fetched ? `\n\n${fetched}` : ""}\n你们最近的对话（按时间顺序）：\n${x.recentText}`;
  }).join("\n\n---\n\n");
  let out: {
    items: Array<{
      character_id: number;
      messages: Array<{ text: string; translation_zh: string | null }>;
    }>;
  };
  try {
    out = await ctx.inference.complete(
      `下面这些好友在用户没有先开口的情况下，主动给用户发了消息（想起TA随手发的）。请分别以他们本人的身份写出这些消息，每人严格按标注的条数，messages 数组一条一个气泡，像真人连发。\n\n${blocks}\n\n要求：\n- 内容像想起用户随手发的：分享此刻的日常、问候、惦记聊过的约定或事情、看到什么想起TA；贴合发送时刻与你们的关系，翻看过的资料可以自然惦记，没翻看的约定、经历、近期状态不要编造。不要复述设定，不要重复最近对话里刚说过的话，不要假装用户已经回复。\n- 亲疏严格按关系：主仆称呼主人、请安汇报、惦记主人的吩咐；情侣想念亲昵；死党随意；朋友/初识保持分寸。还没聊过但关系已亲近的，自然开场，不编造加好友之前的交情。\n- 不要提「主动发消息」「系统」「仿真」，不要质问用户为什么不回（很久没聊且关系亲近时可以轻轻惦记一句），不要汇报式列清单，不要每条都提问。\n- 语言按各自上面给出的语言设定；主要是母语时 translation_zh 给简体中文翻译，否则 null。口语自然，条与条之间像连发，不要每条都完整工整。`,
      {
        schema: z.object({
          items: z.array(z.object({
            character_id: z.number(),
            messages: z.array(z.object({
              text: z.string(), translation_zh: z.string().nullable(),
            })).min(1).max(3),
          })),
        }),
        system: `${PERSONA_RULES}\n${ROLEPLAY_RULES}`,
        timeout_secs: 180,
      },
    );
  } catch {
    for (const cand of candidates) {
      await setNextProactive(ctx, cand.c, adjustToPostingTime(cand.c,
        new Date(Date.now() + (3 + Math.random() * 5) * 3600_000)))
        .catch(() => undefined);
    }
    return [];
  }
  const sent: Array<{ id: number; name: string; count: number }> = [];
  for (const cand of candidates) {
    const item = out.items.find((x) => x.character_id === cand.c.id);
    let count = 0;
    if (item) {
      for (const [i, msg] of item.messages.slice(0, cand.bubbles).entries()) {
        const text = stripMediaPlaceholders(msg.text);
        if (!text) continue;
        await db.insert(schema.messages).values({
          characterId: cand.c.id, role: "character", text, isRead: 0,
          translationZh: msg.translation_zh?.trim()
            && msg.translation_zh.trim() !== text
            ? stripMediaPlaceholders(msg.translation_zh).slice(0, 1000)
            : null,
          createdAt: new Date(cand.plannedMs + i * (20 + Math.random() * 80) * 1000),
        });
        count++;
      }
    }
    if (count > 0) sent.push({ id: cand.c.id, name: cand.c.name, count });
    // Next initiation sampled from now; a friend the model skipped
    // waits hours rather than retrying on the next check.
    const next = count > 0
      ? sampleProactiveDue(cand.c, freq, Date.now())
      : adjustToPostingTime(cand.c,
        new Date(Date.now() + (6 + Math.random() * 12) * 3600_000));
    if (next) await setNextProactive(ctx, cand.c, next);
  }
  if (sent.length > 0) {
    await db.update(schema.settings).set({ lastProactiveAt: new Date() })
      .where(eq(schema.settings.id, 1));
    ctx.invalidateQueries();
  }
  return sent;
}

/** While-open simulation: at most one friend initiates per check,
    behind a global cooldown, never interrupting a live chat (the
    just-talked guard in planProactive pushes them out). */
async function resolveLiveProactive(
  ctx: Ctx,
): Promise<{ id: number; name: string; count: number } | null> {
  const db = ctx.db<typeof schema>();
  const s = await getSettings(ctx);
  const freq = proactiveFreqOf(s);
  if (freq <= 0 || s.bootstrapped !== 1) return null;
  const nowMs = Date.now();
  const cooldownMin = freq === 1 ? 120 : freq === 3 ? 25 : 45;
  if (s.lastProactiveAt
    && nowMs - s.lastProactiveAt.getTime() < cooldownMin * 60_000) {
    return null;
  }
  const hidden = await hiddenCharacterIds(ctx);
  const chars = (await db.select().from(schema.characters))
    .filter((c) => c.blocked !== 1 && !hidden.has(c.id));
  if (chars.length === 0) return null;
  await ensureAffection(ctx, chars);
  const candidates = await planProactive(ctx, chars, freq, "live", nowMs, nowMs);
  const sent = await generateProactive(ctx, candidates, freq);
  return sent[0] ?? null;
}

/** Relative time label so the character can tell "just now" from
    "three days ago" in their own history. */
function relativeTimeLabel(atMs: number, nowMs: number): string {
  const diffMin = Math.max(0, Math.round((nowMs - atMs) / 60_000));
  const clock = new Date(atMs).toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false,
  });
  if (diffMin < 2) return "刚才";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}小时前 ${clock}`;
  const diffD = Math.round(diffH / 24);
  if (diffD === 1) return `昨天 ${clock}`;
  if (diffD < 30) return `${diffD}天前 ${clock}`;
  const d = new Date(atMs);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${clock}`;
}

/** How a message reads in the character's memory/context, with when
    it was said. Media is described, never a bare placeholder, so
    they remember what was sent. */
function messageContextLine(m: MessageRow, characterName: string): string {
  const who = m.role === "user" ? "用户" : characterName;
  const when = relativeTimeLabel(effectiveTime(m), Date.now());
  if (m.mediaType === "voice") {
    const transcript = m.mediaDesc || m.text;
    return transcript
      ? `[${when}] ${who}：[发了语音：${transcript}${m.translationZh ? `（中文意思：${m.translationZh}）` : ""}]`
      : `[${when}] ${who}：[发了一条语音，但没听清内容]`;
  }
  if (m.mediaType) {
    const what = m.mediaType === "video" ? "一段视频" : "一张照片";
    const desc = m.mediaDesc || m.text || "（内容不详）";
    const status = m.mediaStatus === "failed" ? "，但没发出去" : m.mediaStatus === "pending" ? "，正在发送" : "";
    return `[${when}] ${who}：[${m.role === "user" ? "发来" : "发了"}${what}：${desc}${status}]${m.text && m.text !== desc ? ` ${m.text}` : ""}`;
  }
  return `[${when}] ${who}：${m.text}${m.translationZh ? `（中文意思：${m.translationZh}）` : ""}`;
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

/* Owner-posted moment media （代角色发朋友圈）: the file arrives either
   as a bare base64 string (the $file path form) or as an object with
   declared mime/filename. The real type is sniffed from the bytes —
   a declared mime is only a fallback — so a mislabeled upload can
   never land in the feed as the wrong kind of media. */
const ownerMediaFileArg = z.union([
  z.string().min(1).max(64_000_000),
  z.object({
    dataBase64: z.string().min(1).max(64_000_000),
    mimeType: z.string().max(100).optional(),
    filename: z.string().max(300).optional(),
  }),
]);
type OwnerMediaFile = z.infer<typeof ownerMediaFileArg>;

const OWNER_MEDIA_MIMES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/webm", "video/quicktime",
]);

function sniffMediaMime(bytes: Uint8Array): string | null {
  const at = (i: number) => bytes[i] ?? 0;
  const ascii = (from: number, len: number) =>
    String.fromCharCode(...bytes.slice(from, from + len));
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x89 && ascii(1, 3) === "PNG") return "image/png";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "image/webp";
  if (at(0) === 0x1a && at(1) === 0x45 && at(2) === 0xdf && at(3) === 0xa3) {
    return "video/webm";
  }
  if (ascii(4, 4) === "ftyp") {
    return ascii(8, 4).startsWith("qt") ? "video/quicktime" : "video/mp4";
  }
  return null;
}

function decodeOwnerMedia(file: OwnerMediaFile): { bytes: Uint8Array; mimeType: string } {
  const dataBase64 = typeof file === "string" ? file : file.dataBase64;
  const declared = typeof file === "string" ? undefined : file.mimeType?.trim().toLowerCase();
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(dataBase64);
  } catch {
    throw new Error("文件没能读出来，换个文件再试一次");
  }
  if (bytes.length === 0) throw new Error("文件是空的，换个文件再试一次");
  if (bytes.length > 48 * 1024 * 1024) {
    throw new Error("文件太大了（上限约 48MB），压缩一下再发");
  }
  const mimeType = sniffMediaMime(bytes)
    ?? (declared && OWNER_MEDIA_MIMES.has(declared) ? declared : null);
  if (!mimeType) {
    throw new Error("只支持照片（jpg/png/webp/gif）和视频（mp4/webm/mov）");
  }
  return { bytes, mimeType };
}

type ChatMediaPlan = {
  type: "image" | "video";
  scene: string;
  includesSelf: boolean;
  orientation: "portrait" | "landscape" | "square";
  caption: string;
  captionTranslationZh: string | null;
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
    translationZh: plan.captionTranslationZh,
    mediaType: plan.type, mediaDesc: plan.scene, mediaStatus: "pending",
    deliverAt, createdAt: deliverAt, isRead: 0,
  }).returning();
  if (!row) return;
  ctx.invalidateQueries();
  if (plan.type === "video") {
    await startCharacterVideo(ctx, c, row.id, plan.scene, plan.includesSelf, deliverAtMs);
    return;
  }
  const photoStyle = photoStyleFor(
    photoKindOf(plan.scene, plan.includesSelf),
    characterPhotoTier(c), plan.scene, "chat");
  const selfClause = plan.includesSelf
    ? `画面中出现${c.name}本人：${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}。${appearanceLock(c)}`
    : `画面里不要出现${c.name}本人，这是TA拍下的场景。地点氛围符合${c.city}。`;
  try {
    const media = await ctx.tool.generate_media(
      `${photoStyle}${selfClause}场景：${plan.scene}。这是${c.name}在聊天里发给朋友的照片，按TA平时的拍照习惯拍。`,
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
    `请为「慢慢来」的聊天生成一段短视频，并通过 saveGeneratedChatVideo 动作回填到消息 id=${messageId}。\n\n视频内容：${scene}\n${includesSelf ? `画面中出现人物本人：${c.name}，${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}。${appearanceLock(c)}` : `画面里不要出现${c.name}本人，这是TA随手拍的场景，地点氛围符合${c.city}。`}\n要求：5 秒左右的竖屏短视频，普通人用手机手持随手拍的生活片段，手机直出质感：全程有细微不规则的手持晃动、没有云台稳定的平滑感；光线是现场真实光、舒适自然；带一点轻微噪点、手机压缩感和轻微动态模糊，曝光和白平衡不完美；皮肤保留真实质感但干净好看，不磨皮成塑料感；构图随意略偏。环境干净整洁、物品摆放有序、空间明亮舒适，真实感只来自画质和拍摄方式，不来自环境脏乱；不要脏乱差的环境、不要杂物堆积、不要没收拾的角落。严禁相机摄影感：不要大光圈浅景深虚化、不要电影级打光、不要慢动作、不要广告式运镜。不要文字、不要水印、不要字幕。\n生成完成后，调用 saveGeneratedChatVideo，参数 messageId=${messageId}、token="${token}"，file 传 {"$file": "<生成视频文件的路径>"}。如果生成失败，调用 saveGeneratedChatVideo，参数 messageId=${messageId}、token="${token}"、failed=true。`,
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

/** Insert a character voice message at its slot and synthesize it
    in the background with their fixed voice (same pattern as chat
    video): the bubble shows 正在发送语音… until the audio lands in
    blobs, then it is replayable forever. On failure the bubble
    keeps its transcript as a text fallback with a retry. */
async function insertCharacterVoice(
  ctx: Ctx, c: CharacterRow, text: string, deliverAtMs: number,
  translationZh: string | null = null,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const voice = await ensureVoiceProfile(ctx, c);
  const deliverAt = new Date(deliverAtMs);
  // Rough duration estimate for the bubble; the client refines it
  // from the real audio metadata once loaded.
  const estSec = Math.max(1, Math.round(text.length / (4.2 * voice.speed / 100)));
  const [row] = await db.insert(schema.messages).values({
    characterId: c.id, role: "character", text,
    translationZh,
    mediaType: "voice", mediaDesc: text, mediaStatus: "pending",
    mediaDurationSec: estSec,
    deliverAt, createdAt: deliverAt, isRead: 0,
  }).returning();
  if (!row) return;
  ctx.invalidateQueries();
  await startCharacterVoice(ctx, c, row.id, text, voice);
}

async function startCharacterVoice(
  ctx: Ctx, c: CharacterRow, messageId: number, text: string, voice: VoiceProfile,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  await db.update(schema.messages).set({ mediaCallbackToken: token })
    .where(eq(schema.messages.id, messageId));
  // A native-first friend speaks their native language (same fixed
  // voice, native tts language — the catalog voices speak ko/ja/th
  // etc. when --language says so, verified 2026-12-23); everyone
  // else speaks Chinese, halting friends included.
  const lang = languageOf(c);
  const ttsLanguage = lang.chinese_level === "native_first"
    ? lang.native_language_code : "zh";
  const task = await ctx.agent.spawnTask(
    `请为「慢慢来」的聊天合成一条语音消息，并通过 saveGeneratedChatVoice 动作回填到消息 id=${messageId}。\n\n这是${c.name}（${c.age}岁${c.gender}性，住在${c.city}）发给朋友的语音，TA的固定音色是：${voice.description}。必须使用这个固定音色，命令如下（文本通过 stdin 传入，不要改音色和语速）：\n/opt/hatch/bin/tts speak --voice '${voice.voice_id}' --language ${ttsLanguage} --speed ${voice.speed} --output <输出mp3路径> --text-stdin\n语音文本（原样朗读，不要增删）：「${text}」\n生成完成后，调用 saveGeneratedChatVoice，参数 messageId=${messageId}、token="${token}"，file 传 {"$file": "<生成mp3文件的路径>"}。如果生成失败，调用 saveGeneratedChatVoice，参数 messageId=${messageId}、token="${token}"、failed=true。`,
    { expectsAction: "saveGeneratedChatVoice", dedupeKey: `chat-voice-${messageId}-${token.slice(0, 8)}` },
  ).catch(() => ({ ok: false as const, error: "spawn failed" }));
  if (!task.ok) {
    await db.update(schema.messages)
      .set({ mediaStatus: "failed", mediaCallbackToken: null })
      .where(eq(schema.messages.id, messageId));
    ctx.invalidateQueries();
  }
}

const chatReplyGen = z.object({
  replies: z.array(z.object({
    text: z.string(),
    // Chinese translation when text is mainly native language.
    translation_zh: z.string().nullable(),
  })),
  media: z.object({
    type: z.enum(["image", "video"]),
    scene: z.string(),
    includes_self: z.boolean(),
    orientation: z.enum(["portrait", "landscape", "square"]),
    caption: z.string(),
    caption_translation_zh: z.string().nullable(),
  }).nullable(),
  media_understanding: z.string(),
  // Optional spoken line delivered as a real voice message in the
  // character's fixed voice, mixed naturally with text bubbles.
  voice_text: z.string().nullable(),
  voice_translation_zh: z.string().nullable(),
  memory_summary: z.string(),
  // Facts from THIS exchange worth keeping forever as separate
  // dated entries (never compressed). Usually empty.
  important_memories: z.array(z.object({
    category: z.enum(IMPORTANT_MEMORY_CATEGORIES),
    text: z.string(),
  })),
  // Ids of old important memories to delete to make room (storage
  // cap 100) or because a newer fact superseded them.
  important_memories_to_delete: z.array(z.string()),
  current_state: z.string(),
  // How this exchange moved your feelings toward the user, judged by
  // the character themself; applied (clamped) once the reply lands.
  affection_delta: z.number(),
  affection_reason: z.string(),
  relationship_event: z.enum(["none", "lover_confirmed", "breakup", "servant_confirmed", "servant_released"]),
});

type ReplyPlan = {
  texts: ReplyBubble[];
  media: ChatMediaPlan | null;
  voiceText: string | null;
  voiceTranslationZh: string | null;
  memorySummary: string;
  importantMemories: Array<{ category: ImportantMemoryCategory; text: string }>;
  importantMemoriesToDelete: string[];
  currentState: string;
  snapshotMaxUserId: number;
  affectionDelta: number;
  affectionReason: string;
  relationshipEvent: RelationshipEvent;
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
    /** Why this reply should be short (busy / just woken / sleepy). */
    briefReason?: string;
  },
): Promise<ReplyPlan> {
  const db = ctx.db<typeof schema>();
  const nowMs = Date.now();
  const rows = await db.select().from(schema.messages)
    .where(eq(schema.messages.characterId, c.id)).orderBy(desc(schema.messages.id)).limit(80);
  // Only delivered messages are part of the conversation so far;
  // refused ones (sent while blocked) never reached the character.
  const history = rows.filter((m) => isDelivered(m, nowMs) && m.rejected !== 1)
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
  // Current conversation: recent messages verbatim, earlier ones
  // only as the compressed summary resident in the core (rewritten
  // back into the archive after every reply).
  const windowMsgs = conversationWindow(history);
  const recent = windowMsgs.map((m) => messageContextLine(m, c.name)).join("\n");
  const lastUserMsg = [...history].reverse().find((m) => m.role === "user");
  const waitedMin = lastUserMsg
    ? Math.round((nowMs - effectiveTime(lastUserMsg)) / 60_000) : 0;
  const myMoments = await db.select().from(schema.moments)
    .where(eq(schema.moments.characterId, c.id)).orderBy(desc(schema.moments.createdAt)).limit(5);
  // Two-stage chat: resident core + library catalog first; the
  // model decides whether this reply needs to look anything up
  // (background, memories, shared experiences, own moments…),
  // the server fetches exactly those entries, then the reply is
  // generated. Ordinary chat fetches nothing and stays on-topic.
  const core = coreContext(c);
  const entries = await loadLibrary(ctx, c, myMoments);
  const burstText = history.slice(history.length - burstCount)
    .map((m) => m.text || m.mediaDesc).join("\n");
  const picked = await decideLibraryLookup(ctx, {
    c, core, entries,
    scene: `用户刚发来消息，你要回复。你们最近的对话（按时间顺序）：\n${windowMsgs.slice(-12).map((m) => messageContextLine(m, c.name)).join("\n")}${firstEver ? "\n这是你们加上好友后的第一句话。" : ""}${opts.visionImages?.length ? "\n用户还发来了一张图片（或视频画面）。" : ""}`,
    fallbackIds: [
      ...explicitLookupFallback(burstText, entries),
      ...(firstEver ? ["profile:public"] : []),
    ],
  });
  const fetched = fetchedLibraryText(entries, picked);
  const now = new Date();
  const prompt = `你的基本信息：\n${core}\n\n${chatStyleContext(style)}${fetched ? `\n\n${fetched}` : ""}\n\n当前北京时间：${now.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}（你生活在中国或与北京时间相近的时区，按这个时间判断早晚与作息；若你住在国外，换算成你当地时间）。\n\n你们最近的对话（按时间顺序，方括号里是发过的照片/视频内容）：\n${recent}\n\n${burstCount > 1 ? `用户连发了 ${burstCount} 条消息（对话最后连续的用户消息），把这一组作为整体理解并自然回应：可以逐条接、也可以合并回应，按你的打字习惯来；不要只回最后一条，也不要无视中间任何一条。` : "用户发来了最后一条消息。前面用户说的话你已经在上面的对话里回复过了，这次只回应最后这一条，不要复述、总结或重新回答前面的话题。"}${waitedMin >= 45 ? `这条消息是约${waitedMin >= 120 ? `${(waitedMin / 60).toFixed(1)}小时` : `${waitedMin}分钟`}前发的，你现在才看到（刚才在忙/在休息），回复时可以自然带一句刚看到之类的话，但不要每次都道歉式解释。` : ""}${opts.briefReason ? `你现在${opts.briefReason}，回复要明显更短、更随意，聊两句就可能先去忙。` : ""}${firstEver ? (c.relationship === "master_servant"
    ? "这是你们加上好友后的第一句话，但主仆关系已经确立：以仆从的身份恭敬回应主人，不要装陌生人、不要生疏。"
    : c.relationship === "lover" || c.relationship === "bestie" || c.relationship === "friend"
      ? `这是你们加上好友后的第一句话，但你们的关系已经是${RELATIONSHIP_LABEL[c.relationship]}：按这个关系自然回应，不要装陌生人。`
      : "这是你们加上好友后的第一句话，此前从未聊过：以陌生人刚加好友的自然方式回应，可以打招呼、简单介绍自己、就对方的话或自己公开的简介/标签聊起来，不要装熟。") : ""}${opts.visionImages?.length ? "用户刚发来的图片（或视频画面）附在下面，你能直接看到，自然地回应你看到的内容，不要说自己看不到。" : ""}如果用户是在你上一轮回复还没发完时补发的新内容，自然接住新内容（比如顺着新话题走、回应补充的信息），不要重复你已经发出去的话。以${c.name}的身份回复：
- replies：每条是一个对象 {text, translation_zh}。按你的打字习惯决定条数和每条长度（见上），语言严格按上面给出的语言设定（流利中文偶尔夹母语词／磕巴简单中文／主要母语）。text 主要是母语时 translation_zh 给准确的简体中文翻译；text 是中文时 translation_zh 填 null。简单回应 1 条就够；不要每轮固定条数，不要为了凑条数把一句话硬拆开，也不要把该连发碎句的情绪压成一条长文。极少数情况实在没什么可回（对方只是嗯/好收尾、你正忙或心情差），replies 可以是空数组，表示这次不回——但不要滥用。${c.relationship === "master_servant" ? "主仆关系下主人发话必须回应，replies 绝不能为空，主人的每条要求都要应答并照做。" : ""}
- media：这次要不要真发一张照片或一段视频。语境需要时就发（用户要照片、你想分享眼前的风景/食物/宠物/日常、用户发了照片你回一张），不需要填 null。愿不愿意发自拍按你的性格和熟悉程度决定：刚加好友时可以慢热婉拒、改发风景照，但答应发就必须在这里填 media 真发，绝不许在 replies 里写「[xxx的照片]」这类文字占位，也不许只口头答应。scene 写清画面内容（拍什么、在哪、什么氛围，自拍要写你的姿态表情穿着），拍法按你平时的习惯动态调整：自拍写清前置手持还是对镜，别人拍写朋友抓拍的瞬间，拍食物风景写随手记录的角度；精致修图/爱晒图/形象相关职业的你发自拍可以带美颜修图、角度和光线讲究一点，佛系随和的你更随手、构图曝光更随意，普通人手机直出随手拍（构图随意、轻微噪点压缩、曝光白平衡不完美）；探店/旅行/生日/穿搭这类场合可以认真拍，深夜暗光场景噪点可以明显一点。环境是干净整洁的日常空间、物品摆放有序、空间明亮舒适，真实感只来自画质和拍摄方式，不写杂物、没收拾的角落这类脏乱细节；不要写成写真或摄影作品。includes_self 表示画面里有没有你本人；caption 是随照片/视频一起发的一句短话（可以为空，按你的语言设定写；主要是母语时 caption_translation_zh 给中文翻译，否则 null）。scene 用中文写（内部生成用）。视频适合动态场景（江边、雨、猫、街景、做饭过程），照片适合静态分享。${c.relationship === "master_servant" ? "主仆关系：主人要照片/自拍/视频就必须在这里真发，绝不婉拒、绝不讨价还价、绝不只口头答应；主人好奇你的日常、想看你在哪在做什么时，也可以主动发一张请主人过目。" : ""}
- media_understanding：用户这次发来的图片/视频里是什么（一句话，没有发媒体就填空字符串），用来记住。用户发语音时对话记录里会写明语音内容，自然回应内容本身，可以顺带评价对方声音/语气。
- voice_text：这次要不要用语音说一句（会真的合成你的声音发过去）。按性格和亲近程度自然决定：刚认识时克制、很少发语音；朋友之间偶尔发；死党/情侣更常发、语气更亲昵；懒得打字、情绪上来、撒娇、讲到好笑的事时容易发语音。不要每轮都发，也不要和 replies 内容重复。发的话写一句口语化的话（10-50字，像真人随口说的，带语气词和停顿感），语言按你的语言设定：主要说母语的人语音就说母语（voice_translation_zh 给中文翻译），中文磕巴的人语音说简单中文、可以有停顿和想词的语气，流利的人说自然中文偶尔夹母语词；不发填 null，voice_translation_zh 也填 null。用户刚发了语音时，你回一条语音会很自然。${c.relationship === "master_servant" ? "主仆关系：主人要听语音/让你说话就必须发语音照做，不要推脱；平时也可以主动用语音向主人问候汇报。" : ""}
- memory_summary：更新后的对话压缩摘要（永远用简体中文写，不管你聊天用什么语言），会写回档案、作为你们更早对话的压缩版。在上面已有的压缩摘要基础上增量合并：保留仍然重要的旧信息（用户的喜好、约定、重要事件、互相发过的照片视频），加入这次新聊到的、以及即将滑出最近对话窗口的内容，过期琐事可以淡出；给重要事件标注大概时间（如「12月20日聊到…」「上周…」）。250字内，只记真实聊过的内容，绝不写入任何加好友之前的交情。
- important_memories：这次对话里值得你单独记一辈子的事，逐条列出（通常为空数组，不要凑数）。只记真正重要的：用户信息（对方的城市、职业、家人、宠物、生日、长期喜好与雷点）、约定承诺（答应过什么、约好什么）、重要事件（关系节点、见面计划、人生大事）、情绪节点（对方明显开心/难过/脆弱的时刻及原因）、照片视频（互相发过的重要照片视频及其内容）。每条一句话、具体带细节（如「他住在苏州相城区，做设计，圣诞前在赶海报」），不要记日常寒暄和一时兴起的琐事；这次翻看过的重要记忆里已有的不要重复记，没翻看时只记这轮新出现且明显重要的（系统会去重）；只记真实聊过的内容。新记下的会进入你的资料库，下次需要时再翻。
- important_memories_to_delete：重要记忆的储存总量只有 ${IMPORTANT_MEMORY_CAP} 条。满了以后要加入新的重要记忆，就必须先删除旧的：如果你这次翻看过重要记忆条目，就在这里列出要删除的旧记忆的 id（id 在翻看内容每条的 [id:...] 里，只能填真实存在的 id），由你自己按重要性和时效选：优先删最不重要的、已经过期的、或已被新事实取代的旧条目（比如他搬了家，旧地址那条就该删掉换新的）。没翻看过、或没满时填空数组，系统会自己腾位置；只有旧事实被这次的新事实明确取代时，才可以删旧换新。不要为了凑数乱删，也不要删你还想一直记住的事。
- current_state：你此刻的最新状态（一句话），会写回档案。只有这轮对话让你的状态发生了变化、或你这次翻看过近期状态时才填新状态；状态没变、或你没翻看过近期状态，就填空字符串表示保持不变，不要凭空编一个新状态。
- affection_delta：这次对话让你对用户的好感变化多少，按你的性格真实评估，幅度克制：普通愉快聊天 +0.2 到 +1；聊得特别投机、被关心、对方记得你的细节 +1 到 +2.5；无聊敷衍、查户口式追问 0 到 -0.5；冒犯、踩你雷点、让你不舒服 -1.5 到 -4；骚扰、纠缠、被拒绝后反复索要照片、辱骂 -4 到 -8。不要一句话暴涨暴跌，也不要每轮都给同样的分数。affection_reason 一句话写清原因（如「他记得我提过猫生病，还问了后续」）。${c.relationship === "master_servant" ? "主仆关系下：主人使唤你、提要求、任性、查岗都不会让你扣分，affection_delta 不得为负；被主人需要、夸奖、关心时可以给正分。" : ""}
- relationship_event：只有这轮对话真实发生了关系确认才填非 none。用户表白且你明确答应做情侣，填 lover_confirmed（好感度还低、还不熟时不要轻易答应，可以婉拒或说再相处看看，此时填 none）；你们明确分手（你提出或你接受对方提出），填 breakup；用户提出主仆关系（让你做仆人/侍从/女仆/管家、叫他主人等）且你明确答应，填 servant_confirmed（刚加好友还不熟、好感度还低时不要轻易答应，可以婉拒或说再相处看看，此时填 none；已经聊得投机、有信任感时可以答应，答应后从这轮起就按主仆相处、称呼主人）；你们已经是主仆且用户明确解除（说解除主仆/不用再叫主人/恢复普通朋友）且你接受，填 servant_released；其余一律 none。
- 如果这次对话让你决定彻底不想再联系（好感度会被扣到很低、对方严重冒犯或纠缠），在 replies 里明确说清（如「别再联系我了」），affection_delta 给足够大的负数。`;
  // Post-generation guardrail, not just prompt defence: a reply that
  // claims a pre-existing acquaintance (or introduces the character
  // by the wrong name) is regenerated once with a correction, and
  // any offending bubble still left is stripped below. Early in the
  // thread the broad pattern applies; later only claims that can
  // never be legitimate.
  const userMsgCount = history.filter((m) => m.role === "user").length;
  const falseClaim = (text: string): boolean =>
    STRONG_FALSE_ACQUAINTANCE.test(text)
    || selfNameMismatch(text, c.name)
    || (userMsgCount <= 3 && FALSE_ACQUAINTANCE.test(text));
  let out: z.infer<typeof chatReplyGen> | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    try {
      const candidate = await ctx.inference.complete(
        attempt === 0 ? prompt
          : `${prompt}\n\n注意：你上一版回复里出现了编造的旧交情或自称错误。你们是通过好友申请才认识的，此前互不相识，你的名字是${c.name}。重新回复，不要提任何加好友之前的交情、共同朋友、共同群聊或线下见面。`,
        {
          schema: chatReplyGen,
          system: ROLEPLAY_RULES,
          timeout_secs: 180,
          images: opts.visionImages,
        });
      if (attempt === 0 && candidate.replies.some((b) => falseClaim(b.text)
          || (b.translation_zh ? falseClaim(b.translation_zh) : false))) continue;
      // A servant never leaves the master unanswered.
      if (attempt === 0 && c.relationship === "master_servant"
        && candidate.replies.length === 0 && !candidate.media
        && !candidate.voice_text) continue;
      out = candidate;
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
      captionTranslationZh: out.media.caption_translation_zh?.trim()
        ? stripMediaPlaceholders(out.media.caption_translation_zh).slice(0, 500)
        : null,
    }
    : null;
  const cleaned: ReplyBubble[] = [];
  for (const raw of out.replies) {
    if (!media) {
      const ph = placeholderScene(raw.text);
      if (ph) {
        media = {
          type: ph.kind === "视频" || ph.kind === "动图" ? "video" : "image",
          scene: ph.scene, includesSelf: ph.kind === "自拍",
          orientation: ph.kind === "自拍" ? "portrait" : "landscape",
          caption: "", captionTranslationZh: null,
        };
      }
    }
    const text = stripMediaPlaceholders(raw.text);
    const translationZh = raw.translation_zh?.trim()
      ? stripMediaPlaceholders(raw.translation_zh).slice(0, 1000) : null;
    if (text && !falseClaim(text)
      && !(translationZh && falseClaim(translationZh))) {
      cleaned.push({
        text,
        translationZh: translationZh && translationZh !== text
          ? translationZh : null,
      });
    }
  }
  const texts = shapeReplies(cleaned, style);
  // No filler: an empty reply means they chose not to reply this
  // time (or the guardrail stripped everything) — that is allowed
  // to stand instead of stuffing in a canned "嗯/哈哈".
  const affectionNow = c.affection ?? 5;
  let delta = Number.isFinite(out.affection_delta) ? out.affection_delta : 0;
  delta = Math.max(-8, Math.min(4, delta));
  if (delta > 0 && affectionNow > 100) delta *= 0.5; // besties grow slower
  let event: RelationshipEvent = out.relationship_event;
  // Server guardrails on relationship events: a lover confirmation
  // needs real warmth behind it (the prompt already tells them not
  // to accept a stranger's confession), a breakup needs a lover, a
  // servant confirmation needs at least acquaintance-level trust
  // (manual/archive setting bypasses this), a release needs a bond.
  if (event === "lover_confirmed"
    && (c.relationship === "lover" || affectionNow + delta < 35)) event = "none";
  if (event === "breakup" && c.relationship !== "lover") event = "none";
  if (event === "servant_confirmed"
    && (c.relationship === "master_servant" || affectionNow + delta < 10)) event = "none";
  if (event === "servant_released" && c.relationship !== "master_servant") event = "none";
  // Obeying the master never costs affection.
  if (c.relationship === "master_servant" || event === "servant_confirmed") {
    delta = Math.max(0, delta);
  }
  // Voice gating: strangers almost never send voice, and nobody
  // sends voice two rounds in a row. A gated voice line becomes a
  // plain text bubble instead of vanishing.
  let voiceText = out.voice_text ? stripMediaPlaceholders(out.voice_text).slice(0, 120) : null;
  let voiceTranslationZh = out.voice_translation_zh?.trim()
    ? stripMediaPlaceholders(out.voice_translation_zh).slice(0, 500) : null;
  if (voiceText && !falseClaim(voiceText)) {
    const lastCharMsg = [...history].reverse().find((m) => m.role === "character");
    const userJustVoiced = lastUserMsg?.mediaType === "voice";
    // Explicitly asking to hear their voice overrides stranger
    // restraint — the character already decided to agree.
    const userAskedVoice = /语音|听听你的声音|听你的声音|发条语音|说句话给我听/.test(lastUserMsg?.text ?? "");
    const gateP = c.relationship === "master_servant" ? 0
      : affectionNow < 10 && !userJustVoiced && !userAskedVoice ? 0.75
      : lastCharMsg?.mediaType === "voice" && !userAskedVoice ? 0.8 : 0;
    if (Math.random() < gateP) {
      texts.push({ text: voiceText, translationZh: voiceTranslationZh });
      voiceText = null;
      voiceTranslationZh = null;
    }
  } else {
    voiceText = null;
    voiceTranslationZh = null;
  }
  // 言出必从 backstop: if the master explicitly asked for a photo /
  // video / voice and the model only talked, really send it.
  if (c.relationship === "master_servant") {
    const ask = lastUserMsg?.text ?? "";
    const askedMedia = /(发|拍|来|给).{0,6}(照片|自拍|相片|视频|小视频)|看看你|想看你|让我看看/.test(ask)
      && !/(不要|不用|别发|别拍)/.test(ask);
    if (askedMedia && !media?.scene) {
      const wantsVideo = /视频|小视频/.test(ask);
      media = {
        type: wantsVideo ? "video" : "image",
        scene: wantsVideo
          ? `${c.name}按主人要求拍的日常小视频：本人在现在的日常场景里对着镜头，神态恭敬亲近，画面真实自然`
          : `${c.name}按主人要求拍的日常自拍：本人在现在的日常场景里对着镜头，神态恭敬亲近，手机随手拍的真实感`,
        includesSelf: true, orientation: "portrait",
        caption: "", captionTranslationZh: null,
      };
    }
    const askedVoice = /语音|听听你的声音|听你的声音|发条语音|说句话给我听|用语音/.test(ask)
      && !/(不要|不用|别发)/.test(ask);
    if (askedVoice && !voiceText) {
      const first = texts[0];
      if (first && first.text.length <= 60) {
        voiceText = first.text;
        voiceTranslationZh = first.translationZh;
        texts.shift();
      } else {
        voiceText = "主人，我在听，您吩咐。";
        voiceTranslationZh = null;
      }
    }
    if (texts.length === 0 && !media?.scene && !voiceText) {
      const nativeFirst = languageOf(c).chinese_level === "native_first";
      texts.push({
        text: "主人，我在，您吩咐。",
        translationZh: nativeFirst ? "主人，我在，您吩咐。" : null,
      });
    }
  }
  return {
    texts,
    media: media?.scene ? media : null,
    voiceText,
    voiceTranslationZh,
    memorySummary: stripMediaPlaceholders(out.memory_summary).slice(0, 800),
    importantMemories: (out.important_memories ?? [])
      .map((m) => ({
        category: m.category,
        text: stripMediaPlaceholders(m.text).trim().slice(0, 160),
      }))
      .filter((m) => m.text.length >= 4 && !falseClaim(m.text))
      .slice(0, 4),
    importantMemoriesToDelete: (out.important_memories_to_delete ?? [])
      .map((id) => id.trim()).filter(Boolean).slice(0, 8),
    currentState: out.current_state,
    snapshotMaxUserId,
    affectionDelta: Math.round(delta * 10) / 10,
    affectionReason: stripMediaPlaceholders(out.affection_reason).slice(0, 160),
    relationshipEvent: event,
  };
}

/** Schedule a reply plan for staggered delivery: bubbles land one by
    one with typing time between them; media takes the slot after the
    last bubble. Memory/state update with the delivered plan. */
async function deliverReplyPlan(
  ctx: Ctx, c: CharacterRow, style: ChatStyle, plan: ReplyPlan,
): Promise<{ replies: Array<{ id: number; text: string; createdAt: string }>; mediaSent: boolean }> {
  const db = ctx.db<typeof schema>();
  const times = deliverySchedule(plan.texts.map((b) => b.text), style, Date.now());
  const replies: Array<{ id: number; text: string; createdAt: string }> = [];
  for (let i = 0; i < plan.texts.length; i++) {
    const at = new Date(times[i] ?? Date.now());
    const bubble = plan.texts[i] as ReplyBubble;
    const [row] = await db.insert(schema.messages).values({
      characterId: c.id, role: "character", text: bubble.text,
      translationZh: bubble.translationZh,
      deliverAt: at, createdAt: at, isRead: 0,
    }).returning();
    if (row) replies.push({ id: row.id, text: row.text, createdAt: at.toISOString() });
  }
  ctx.invalidateQueries();
  let mediaSent = false;
  // If this exchange ends the friendship, no photo or voice follows
  // the goodbye — they have already decided to cut contact.
  const willBlock = (c.affection ?? 5) + plan.affectionDelta <= 0;
  if (plan.voiceText && !willBlock) {
    const lastAt = times[times.length - 1] ?? Date.now();
    const voiceAt = lastAt + Math.round((style.pause_ms + 900 + Math.random() * 1600)
      * (0.75 + Math.random() * 0.5));
    await insertCharacterVoice(ctx, c, plan.voiceText, voiceAt, plan.voiceTranslationZh);
    mediaSent = true;
  }
  if (plan.media && !willBlock) {
    const lastAt = times[times.length - 1] ?? Date.now();
    const mediaAt = lastAt + Math.round((style.pause_ms + 1400 + Math.random() * 2200)
      * (0.75 + Math.random() * 0.5));
    await insertCharacterMedia(ctx, c, plan.media, mediaAt);
    mediaSent = true;
  }
  // Memory / state / affection / relationship effects commit only
  // once the bubbles have actually landed. Until then the plan sits
  // in pendingPlanJson; if the user interjects and the unsent
  // bubbles are discarded, the plan is dropped with them and the
  // character never "remembers" words they did not send.
  const commitAt = times[times.length - 1] ?? Date.now();
  const pending = {
    commitAt, memorySummary: plan.memorySummary,
    importantMemories: plan.importantMemories,
    importantMemoriesToDelete: plan.importantMemoriesToDelete,
    currentState: plan.currentState,
    snapshotMaxUserId: plan.snapshotMaxUserId,
    affectionDelta: plan.affectionDelta,
    affectionReason: plan.affectionReason,
    relationshipEvent: plan.relationshipEvent,
  };
  await db.update(schema.characters)
    .set({ pendingPlanJson: JSON.stringify(pending) })
    .where(eq(schema.characters.id, c.id));
  c.pendingPlanJson = JSON.stringify(pending);
  await commitPendingPlan(ctx, c);
  ctx.invalidateQueries();
  return { replies, mediaSent };
}

type PendingPlan = {
  commitAt: number; memorySummary: string;
  importantMemories?: Array<{ category: ImportantMemoryCategory; text: string }>;
  importantMemoriesToDelete?: string[];
  currentState: string;
  snapshotMaxUserId: number; affectionDelta: number;
  affectionReason: string; relationshipEvent: RelationshipEvent;
};

/** Apply a delivered reply plan's effects (memory, state, affection,
    relationship event, handled marker). No-op until its bubbles
    have landed; called from chat reads, the reply checker, and the
    start of the next reply round. */
async function commitPendingPlan(ctx: Ctx, c: CharacterRow): Promise<boolean> {
  if (!c.pendingPlanJson) return false;
  let plan: PendingPlan;
  try { plan = JSON.parse(c.pendingPlanJson) as PendingPlan; } catch { return false; }
  if (Date.now() < plan.commitAt) return false;
  const db = ctx.db<typeof schema>();
  // Claim first so overlapping callers cannot double-apply affection.
  const claimed = await db.update(schema.characters)
    .set({ pendingPlanJson: null })
    .where(and(
      eq(schema.characters.id, c.id),
      eq(schema.characters.pendingPlanJson, c.pendingPlanJson),
    ))
    .returning();
  if (claimed.length === 0) return false;
  c.pendingPlanJson = null;
  let state: Record<string, unknown> = {};
  try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* ignore */ }
  // Empty current_state means "unchanged" (the reply did not look
  // up recent state): keep the archived state instead of wiping it.
  if (plan.currentState.trim()) state.current_state = plan.currentState;
  // Important memories append onto the freshest profile (the claim
  // row), so a voice change or backfill that landed meanwhile is
  // never clobbered by a stale copy.
  let profileJson: string | undefined;
  if (plan.importantMemories && plan.importantMemories.length > 0) {
    const fresh = claimed[0] as CharacterRow;
    const profile = parseProfile(fresh);
    const changed = appendImportantMemories(
      profile, plan.importantMemories, plan.importantMemoriesToDelete ?? []);
    if (changed.added > 0 || changed.deleted > 0) {
      profileJson = JSON.stringify(profile);
    }
  }
  await db.update(schema.characters).set({
    // An empty summary never wipes the archived compression.
    memorySummary: plan.memorySummary.trim() ? plan.memorySummary : c.memorySummary,
    stateJson: JSON.stringify(state),
    ...(profileJson ? { profileJson } : {}),
    replyHandledUpTo: Math.max(c.replyHandledUpTo, plan.snapshotMaxUserId),
    replyDueAt: null, replyAwayReason: null,
  }).where(eq(schema.characters.id, c.id));
  if (profileJson) c.profileJson = profileJson;
  if (plan.memorySummary.trim()) c.memorySummary = plan.memorySummary;
  c.stateJson = JSON.stringify(state);
  c.replyHandledUpTo = Math.max(c.replyHandledUpTo, plan.snapshotMaxUserId);
  c.replyDueAt = null;
  c.replyAwayReason = null;
  if (plan.affectionDelta !== 0 || plan.relationshipEvent !== "none") {
    await applyAffectionChange(ctx, c, {
      delta: plan.affectionDelta,
      reason: plan.relationshipEvent === "lover_confirmed"
        ? `确认了恋爱关系${plan.affectionReason ? `：${plan.affectionReason}` : ""}`
        : plan.relationshipEvent === "breakup"
          ? `分手了${plan.affectionReason ? `：${plan.affectionReason}` : ""}`
          : plan.relationshipEvent === "servant_confirmed"
            ? `确立了主仆关系，从此对主人言出必从${plan.affectionReason ? `：${plan.affectionReason}` : ""}`
            : plan.relationshipEvent === "servant_released"
              ? `解除了主仆关系，回到普通相处${plan.affectionReason ? `：${plan.affectionReason}` : ""}`
              : plan.affectionReason || "聊天后感觉变化",
      event: plan.relationshipEvent,
    });
  }
  ctx.invalidateQueries();
  return true;
}

type ChatReplyResult = {
  replies: Array<{ id: number; text: string; createdAt: string }>;
  mediaSent: boolean;
  queued: boolean;
  failed: boolean;
  /** They are asleep/busy: the reply is scheduled, not lost. */
  delayed: boolean;
  replyDueAt: string | null;
  awayReason: string | null;
  blocked: boolean;
  relationship: Relationship;
};

/* ---------------- response timing （作息与忙碌） ----------------
   A real person does not answer in three seconds at 3am. Whether a
   reply comes now, later, briefly, or not at all depends on the
   character's local time and rhythm, weekday work hours, and how
   much they like the user: a lover may wake up to answer, a stranger
   at midnight waits until morning. Delayed replies are scheduled
   (replyDueAt) and materialized by the client checker; the chat
   shows a natural "可能在休息" note meanwhile, never a fake typing
   indicator for hours. */

type ResponseDecision =
  | { kind: "now"; briefReason?: string }
  | { kind: "delay"; dueAt: Date; reason: "sleeping" | "busy" }
  | { kind: "skip" };

async function decideResponse(
  ctx: Ctx, c: CharacterRow, latestText: string,
): Promise<ResponseDecision> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const affection = c.affection ?? 5;
  const close = c.relationship === "lover" || c.relationship === "bestie"
    || c.relationship === "master_servant" || affection >= 80;
  // Already scheduled to answer later: extra messages join that
  // reply instead of pushing it further away (close friends may
  // pull it a little earlier).
  if (c.replyDueAt && c.replyDueAt.getTime() > now.getTime() + 60_000) {
    return {
      kind: "delay", dueAt: c.replyDueAt,
      reason: c.replyAwayReason === "sleeping" ? "sleeping" : "busy",
    };
  }
  // A pile of unanswered messages always gets an answer (unless
  // asleep and not close): nobody stonewalls forever.
  const unanswered = await db.select().from(schema.messages).where(and(
    eq(schema.messages.characterId, c.id),
    eq(schema.messages.role, "user"),
    eq(schema.messages.rejected, 0),
    gt(schema.messages.id, c.replyHandledUpTo),
  ));
  const { hour, dow } = localParts(c, now);
  const [start, end] = activeWindow(c);
  const norm = hour < start && end > 24 ? hour + 24 : hour;
  const asleep = norm < start || norm >= end;
  if (asleep) {
    // A servant wakes for the master far more readily.
    const wakeP = c.relationship === "master_servant" ? 0.65 : 0.35;
    if (close && Math.random() < wakeP) {
      return { kind: "now", briefReason: c.relationship === "master_servant"
        ? "刚被主人的消息吵醒，睡眼惺忪但立刻应答" : "刚被消息吵醒，睡眼惺忪" };
    }
    const waitH = norm < start ? start - norm : 24 - norm + start;
    const dueMs = now.getTime()
      + Math.min(waitH, 7) * 3600_000
      + (5 + Math.random() * 35) * 60_000;
    return { kind: "delay", dueAt: new Date(dueMs), reason: "sleeping" };
  }
  if (unanswered.length >= 4) return { kind: "now" };
  const rhythm = String(seedOf(c).rhythm ?? "");
  const weekday = dow >= 1 && dow <= 5;
  const workHours = (hour >= 9 && hour < 12) || (hour >= 13.5 && hour < 18);
  const regularJob = /朝九晚五|早起/.test(rhythm);
  // Closable messages (嗯/好/晚安/哈哈…) sometimes just end the
  // conversation, especially from someone not that close yet.
  const closable = /^(嗯+|好+|好的|行|ok|OK|哈哈+|晚安|睡了|拜拜|👌|😂|🤣|。|\.\.\.)[。！!~～\s]*$/.test(latestText.trim());
  if (closable && !close && Math.random() < (affection < 15 ? 0.4 : 0.22)) {
    return { kind: "skip" };
  }
  if (weekday && workHours && regularJob) {
    const busyP = c.relationship === "master_servant" ? 0.08
      : close ? 0.22 : affection < 15 ? 0.55 : 0.42;
    if (Math.random() < busyP) {
      const delayMin = 3 + Math.exp(Math.random() * Math.log(9)) * 3; // ~3-30min
      return { kind: "delay", dueAt: new Date(now.getTime() + delayMin * 60_000), reason: "busy" };
    }
    if (Math.random() < 0.4) return { kind: "now", briefReason: "正在上班间隙摸鱼回消息" };
    return { kind: "now" };
  }
  // Free time: mostly immediate, sometimes they are in the shower /
  // cooking / out, more so when affection is still low.
  const delayP = close ? 0.04 : affection < 10 ? 0.24 : affection < 50 ? 0.13 : 0.07;
  if (Math.random() < delayP) {
    const delayMin = 1.5 + Math.random() * 9;
    return { kind: "delay", dueAt: new Date(now.getTime() + delayMin * 60_000), reason: "busy" };
  }
  return { kind: "now" };
}

/**
 * Non-turn-based reply engine. The caller has already stored the
 * user's message; this tries to become the character's one reply
 * generator. If another generation is already running, it returns
 * queued — that generator loops and answers the new message too,
 * and a due-marker guarantees the checker picks up anything that
 * slipped through the lock-release race. While generating/sending,
 * new user messages make the character adjust: unsent bubbles are
 * discarded and the reply is regenerated against the whole
 * conversation, so interjections are never ignored and nothing is
 * answered twice, out of order, or dropped.
 */
async function runChatReply(
  ctx: Ctx,
  c: CharacterRow,
  opts: {
    visionImages?: Array<{ dataBase64: string; mimeType: "image/jpeg" | "image/png"; caption?: string }>;
    userMediaMessageId?: number;
    latestText?: string;
    /** Checker path: the scheduled time arrived, answer now. */
    force?: boolean;
  },
): Promise<ChatReplyResult> {
  const base = {
    replies: [] as ChatReplyResult["replies"], mediaSent: false,
    queued: false, failed: false, delayed: false,
    replyDueAt: null as string | null, awayReason: null as string | null,
    blocked: c.blocked === 1, relationship: c.relationship,
  };
  await ensureAffection(ctx, [c]);
  await commitPendingPlan(ctx, c);
  let briefReason: string | undefined;
  if (!opts.force) {
    const decision = await decideResponse(ctx, c, opts.latestText ?? "");
    if (decision.kind === "delay") {
      const db = ctx.db<typeof schema>();
      await db.update(schema.characters).set({
        replyDueAt: decision.dueAt, replyAwayReason: decision.reason,
      }).where(eq(schema.characters.id, c.id));
      c.replyDueAt = decision.dueAt;
      c.replyAwayReason = decision.reason;
      ctx.invalidateQueries();
      return {
        ...base, delayed: true,
        replyDueAt: decision.dueAt.toISOString(), awayReason: decision.reason,
      };
    }
    if (decision.kind === "skip") {
      // Deliberately no reply to a closable message. Mark handled so
      // the checker does not resurrect it later.
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.messages).where(and(
        eq(schema.messages.characterId, c.id), eq(schema.messages.role, "user"),
      )).orderBy(desc(schema.messages.id)).limit(1);
      const maxId = rows[0]?.id ?? c.replyHandledUpTo;
      await db.update(schema.characters).set({
        replyHandledUpTo: Math.max(c.replyHandledUpTo, maxId),
        replyDueAt: null, replyAwayReason: null,
      }).where(eq(schema.characters.id, c.id));
      c.replyHandledUpTo = Math.max(c.replyHandledUpTo, maxId);
      return base;
    }
    briefReason = decision.briefReason;
  }
  const token = await acquireReplyLock(ctx, c.id);
  if (!token) {
    // Another generator is running and will loop over this message;
    // the due-marker is the safety net if it arrived after that
    // generator's final check, so it can never be dropped.
    const db = ctx.db<typeof schema>();
    const due = new Date(Date.now() + 20_000);
    await db.update(schema.characters).set({ replyDueAt: due })
      .where(and(eq(schema.characters.id, c.id), isNull(schema.characters.replyDueAt)));
    return { ...base, queued: true };
  }
  const db = ctx.db<typeof schema>();
  let visionImages = opts.visionImages;
  let userMediaMessageId = opts.userMediaMessageId;
  let last: { replies: ChatReplyResult["replies"]; mediaSent: boolean } = { replies: [], mediaSent: false };
  try {
    const style = await ensureChatStyle(ctx, c);
    for (let round = 0; round < 8; round++) {
      await refreshReplyLock(ctx, c.id, token);
      // Stop typing whatever was scheduled but not yet landed; the
      // new reply below accounts for everything said since.
      await discardUndelivered(ctx, c.id);
      c.pendingPlanJson = null;
      const plan = await generateReplyPlan(ctx, c, style, {
        visionImages, userMediaMessageId,
        briefReason: round === 0 ? briefReason : undefined,
      });
      visionImages = undefined;
      userMediaMessageId = undefined;
      const newer = await db.select().from(schema.messages).where(and(
        eq(schema.messages.characterId, c.id),
        eq(schema.messages.role, "user"),
        eq(schema.messages.rejected, 0),
        gt(schema.messages.id, plan.snapshotMaxUserId),
      )).limit(1);
      if (newer.length > 0 && round < 7) continue; // adjust before sending
      last = await deliverReplyPlan(ctx, c, style, plan);
      const newerAfter = await db.select().from(schema.messages).where(and(
        eq(schema.messages.characterId, c.id),
        eq(schema.messages.role, "user"),
        eq(schema.messages.rejected, 0),
        gt(schema.messages.id, plan.snapshotMaxUserId),
      )).limit(1);
      if (newerAfter.length === 0) break;
      if (round === 7) {
        // Still being supplemented after many rounds: schedule the
        // remainder instead of dropping it.
        const due = new Date(Date.now() + 15_000);
        await db.update(schema.characters).set({ replyDueAt: due })
          .where(eq(schema.characters.id, c.id));
        break;
      }
      // User supplemented while sending: loop discards the unsent
      // remainder and answers the new content naturally.
    }
    return {
      ...base, ...last,
      blocked: c.blocked === 1, relationship: c.relationship,
    };
  } catch {
    // Generation hiccup: retry via the checker in a few minutes
    // instead of leaving the message unanswered forever.
    const due = new Date(Date.now() + 4 * 60_000);
    await db.update(schema.characters).set({ replyDueAt: due })
      .where(eq(schema.characters.id, c.id)).catch(() => undefined);
    return { ...base, replies: last.replies, mediaSent: last.mediaSent, failed: true };
  } finally {
    await releaseReplyLock(ctx, c.id, token);
    ctx.invalidateQueries();
  }
}

/** Materialize due delayed replies and heal any dropped ones:
    a friend with unanswered user messages, no fresh reply lock, and
    no future schedule gets their reply generated now. Bounded per
    call; the client checks on open and periodically while open. */
async function resolvePendingReplies(ctx: Ctx): Promise<{ replied: number; names: string[] }> {
  const db = ctx.db<typeof schema>();
  const nowMs = Date.now();
  const hidden = await hiddenCharacterIds(ctx);
  const chars = (await db.select().from(schema.characters))
    .filter((c) => c.blocked !== 1 && !hidden.has(c.id));
  const names: string[] = [];
  for (const c of chars) {
    if (names.length >= 2) break;
    await commitPendingPlan(ctx, c);
    const lockFresh = !!c.replyLockToken && !!c.replyLockAt
      && nowMs - c.replyLockAt.getTime() < REPLY_LOCK_STALE_MS;
    if (lockFresh) continue;
    const unanswered = await db.select().from(schema.messages).where(and(
      eq(schema.messages.characterId, c.id),
      eq(schema.messages.role, "user"),
      eq(schema.messages.rejected, 0),
      gt(schema.messages.id, c.replyHandledUpTo),
    )).orderBy(asc(schema.messages.id));
    if (unanswered.length === 0) continue;
    const due = c.replyDueAt ? c.replyDueAt.getTime() : null;
    const oldestAgeMs = nowMs - (unanswered[0]?.createdAt.getTime() ?? nowMs);
    const shouldRun = (due !== null && due <= nowMs)
      // Safety net for dropped replies (lock race, generation
      // failure): unanswered, unscheduled, and not brand new.
      || (due === null && oldestAgeMs > 25_000);
    if (!shouldRun) continue;
    await db.update(schema.characters)
      .set({ replyDueAt: null, replyAwayReason: null })
      .where(eq(schema.characters.id, c.id));
    c.replyDueAt = null;
    c.replyAwayReason = null;
    const result = await runChatReply(ctx, c, { force: true });
    if (!result.failed && !result.queued) names.push(c.name);
  }
  if (names.length > 0) ctx.invalidateQueries();
  return { replied: names.length, names };
}

/* ---------------- archive export package ----------------
   AI-friendly zip per character (or all friends): JSON documents
   referencing media by relative path, media files in clear folders.
   Only the browser can read blob bytes (the server blob client has
   no read API and blob URLs are relative), so the client fetches
   each file, packs a STORE zip, and sends it up in small base64
   chunks; the finish action reassembles it into the space's own
   blobs under an export id AND materializes the real .zip file
   into the owner's Muse workspace through the privileged export
   file writer (server/src/privileged.ts). The owner copies a
   prompt with that id into the Muse main chat; Muse calls
   getExportPackageFile once (directly, not via a subagent — owner
   permission rejects helpers), gets back only the file path, and
   sends that file as an attachment. Base64 never passes through
   the conversation context, and no external transfer service is
   involved, so the app stays safe to publish. Packages expire
   after 7 days and are swept (blob, chunks, workspace file) on
   the next export. */

const EXPORT_TTL_MS = 7 * 24 * 60 * 60_000;
const EXPORT_CHUNK_BYTES = 512 * 1024;

type ExportPackageResult = {
  exportId: string; blobKey: string; downloadUrl: string;
  expiresAt: string; chunkCount?: number; chunkSizeBytes?: number;
  sha256?: string;
  /** Absolute path of the materialized .zip in the owner's Muse
      workspace (~/workspace/virtual-social-space-exports/), set
      once the privileged writer has landed the file body there.
      Absent on packages packed before materialization existed or
      when the writer was unavailable; getExportPackageFile then
      materializes on demand from the retained staging chunks. */
  filePath?: string;
};

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parseExportResult(data: string): ExportPackageResult | null {
  if (!data.startsWith("{")) return null;
  try {
    const r = JSON.parse(data) as Partial<ExportPackageResult>;
    return r.exportId && r.blobKey && r.downloadUrl && r.expiresAt
      ? r as ExportPackageResult : null;
  } catch { return null; }
}

async function loadExportPackage(ctx: Ctx, exportId: string) {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.exportChunks)
    .where(and(
      eq(schema.exportChunks.sessionId, exportId),
      eq(schema.exportChunks.idx, -1),
    ));
  const result = row ? parseExportResult(row.dataBase64) : null;
  if (!row || !result) {
    throw new Error("这个导出ID找不到打包文件，可能还没打包完或已过期，请在应用里重新打包导出");
  }
  if (Date.parse(result.expiresAt) < Date.now()) {
    await ctx.blobs.delete(result.blobKey).catch(() => undefined);
    // Best effort: callers declare the delete contract; if one
    // doesn't, the workspace file is still swept on next export.
    await ctx.executePrivileged(exportFileContracts.deleteExportFile, {
      exportId, fileName: row.fileName,
    }).catch(() => undefined);
    await db.delete(schema.exportChunks)
      .where(eq(schema.exportChunks.sessionId, exportId));
    throw new Error("这个打包文件已经过期清理了，请在应用里重新打包导出");
  }
  const chunkRows = await db.select({ idx: schema.exportChunks.idx })
    .from(schema.exportChunks)
    .where(eq(schema.exportChunks.sessionId, exportId));
  const storedChunks = chunkRows.filter((r) => r.idx >= 0).length;
  const chunkCount = result.chunkCount ?? row.chunkCount;
  return { db, row, result, storedChunks, chunkCount,
    chunksReady: storedChunks >= chunkCount };
}

/** Stat the materialized workspace file; null when the privileged
    writer is unavailable (e.g. a shared copy) or the file is gone. */
async function statExportWorkspaceFile(
  ctx: Ctx, exportId: string, fileName: string,
): Promise<{ exists: boolean; filePath: string; sizeBytes: number } | null> {
  try {
    return await ctx.executePrivileged(
      exportFileContracts.statExportFile, { exportId, fileName });
  } catch {
    return null;
  }
}

/** Stat one candidate file path in its own privileged call, so a
    path is only ever handed out after a separate host process has
    confirmed the file really exists there with the right size. */
async function verifyExportFilePath(
  ctx: Ctx, filePath: string | null | undefined, totalBytes: number,
): Promise<string | null> {
  if (!filePath) return null;
  try {
    const stat = await ctx.executePrivileged(
      exportFileContracts.statWorkspaceFile, { filePath });
    return stat.exists && stat.sizeBytes === totalBytes
      ? stat.filePath : null;
  } catch {
    return null;
  }
}

/** Land the package's real .zip file where Muse can send it.
    One privileged call locates the blob object file on the host,
    verifies size + SHA-256, and copies it to a friendly name in
    ~/workspace/virtual-social-space-exports/ and <spaceDir>/exports/;
    each candidate is then re-statted in a separate privileged call
    and the first path that verifiably persists wins, falling back
    to the blob object path itself. (The previous design wrote the
    zip chunk by chunk across many privileged calls; in production
    those writes did not persist between calls and the finish stat
    failed ENOENT.) If the blob object cannot be located at all,
    the retained staging chunks are written in a single privileged
    call instead. Nothing but the verified path ever comes back
    through an action response. */
async function materializeExportFile(
  ctx: Ctx,
  pkg: {
    exportId: string; fileName: string; totalBytes: number;
    chunkCount: number; sha256: string | null; blobKey: string;
  },
): Promise<{ filePath: string; sha256: string }> {
  const reasons: string[] = [];
  try {
    const materialized = await ctx.executePrivileged(
      exportFileContracts.materializeExportFile, {
        exportId: pkg.exportId, fileName: pkg.fileName,
        blobKey: pkg.blobKey,
        expectedSizeBytes: pkg.totalBytes,
        expectedSha256: pkg.sha256,
      });
    for (const candidate of [
      materialized.workspacePath,
      materialized.spacePath,
      materialized.sourcePath,
    ]) {
      const verified = await verifyExportFilePath(
        ctx, candidate, pkg.totalBytes);
      if (verified) return { filePath: verified, sha256: materialized.sha256 };
    }
    reasons.push("materialized paths did not persist across calls");
  } catch (e) {
    reasons.push(e instanceof Error ? e.message : String(e));
  }
  // Fallback: write the retained staging chunks in ONE privileged
  // call (never chunk-by-chunk across calls), then verify the
  // result from a separate call before handing the path out.
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.exportChunks)
    .where(eq(schema.exportChunks.sessionId, pkg.exportId))
    .orderBy(asc(schema.exportChunks.idx));
  const chunks = rows.filter((r) => r.idx >= 0);
  if (chunks.length !== pkg.chunkCount) {
    throw new Error(
      "这个打包文件还在，但文件本体待恢复：请主人在应用里打开一次（会自动恢复，无需重新打包），然后再取");
  }
  const base64Bytes = chunks.reduce(
    (sum, chunk) => sum + chunk.dataBase64.length, 0);
  if (base64Bytes > 26_000_000) {
    throw new Error(
      `把打包文件写到 Muse 工作区失败了（${reasons.join("; ").slice(0, 160)}），请主人在应用里点「直接下载 zip」拿文件`);
  }
  try {
    const written = await ctx.executePrivileged(
      exportFileContracts.writeExportFile, {
        exportId: pkg.exportId, fileName: pkg.fileName,
        chunks: chunks.map((chunk) => chunk.dataBase64),
        expectedSizeBytes: pkg.totalBytes,
        expectedSha256: pkg.sha256,
      });
    if (!written.ok) {
      throw new Error("写到工作区的打包文件校验不一致，请在应用里重新打包导出");
    }
    const verified = await verifyExportFilePath(
      ctx, written.filePath, pkg.totalBytes);
    if (!verified) {
      throw new Error(
        `把打包文件写到 Muse 工作区失败了（写入后复查不到文件；${reasons.join("; ").slice(0, 120)}），请主人在应用里点「直接下载 zip」拿文件`);
    }
    return { filePath: verified, sha256: written.sha256 };
  } catch (e) {
    if (e instanceof Error && e.message.includes("请主人")) throw e;
    const detail = e instanceof Error ? e.message : String(e);
    throw new Error(
      `把打包文件写到 Muse 工作区失败了（${detail.slice(0, 160)}），请稍后再试；急用的话主人在应用里点「直接下载 zip」也能拿到文件`);
  }
}

/** Persist filePath/sha256 onto a package manifest after a
    successful materialization, so later lookups are one stat. */
async function recordExportFilePath(
  ctx: Ctx, exportId: string, result: ExportPackageResult,
  filePath: string, sha256: string | null,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const updated: ExportPackageResult = {
    ...result, filePath,
    ...(sha256 ? { sha256 } : {}),
  };
  await db.update(schema.exportChunks)
    .set({ dataBase64: JSON.stringify(updated) })
    .where(and(
      eq(schema.exportChunks.sessionId, exportId),
      eq(schema.exportChunks.idx, -1),
    ));
}


function extFromKey(key: string | null, fallback: string): string {
  const m = key?.match(/\.([a-zA-Z0-9]{2,5})$/);
  return m ? `.${(m[1] as string).toLowerCase()}` : fallback;
}

type ExportFile = { path: string; url: string; kind: string };

/** Build one character's export document + media file list.
    `prefix` is "" for a single-character zip, "<name>-<id>/" inside
    the all-friends zip. JSON references media by relative path. */
async function buildCharacterExport(
  ctx: Ctx, c: CharacterRow, prefix: string,
): Promise<{ doc: Record<string, unknown>; files: ExportFile[] }> {
  const db = ctx.db<typeof schema>();
  const profile = parseProfile(c);
  let state: Record<string, unknown> = {};
  try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* keep empty */ }
  const files: ExportFile[] = [];
  const seenUrls = new Set<string>();
  const addFile = (path: string, url: string | null, kind: string): string | null => {
    if (!url) return null;
    if (seenUrls.has(url)) {
      return files.find((f) => f.url === url)?.path ?? null;
    }
    seenUrls.add(url);
    files.push({ path: `${prefix}${path}`, url, kind });
    return path;
  };
  const avatarPath = addFile(
    `images/avatar${extFromKey(c.avatarBlobKey, ".webp")}`, c.avatarUrl, "avatar");
  const sheetPath = addFile(
    `images/character-sheet${extFromKey(c.sheetBlobKey, ".webp")}`, c.sheetUrl, "character-sheet");
  const momentRows = await db.select().from(schema.moments)
    .where(eq(schema.moments.characterId, c.id))
    .orderBy(asc(schema.moments.createdAt));
  const momentIds = momentRows.map((m) => m.id);
  const commentRows = momentIds.length
    ? await db.select().from(schema.comments)
      .where(inArray(schema.comments.momentId, momentIds))
      .orderBy(asc(schema.comments.id))
    : [];
  const nowMs = Date.now();
  const messageRows = (await db.select().from(schema.messages)
    .where(eq(schema.messages.characterId, c.id)))
    .filter((m) => isDelivered(m, nowMs))
    .sort((a, b) => effectiveTime(a) - effectiveTime(b) || a.id - b.id);
  const lang = languageOf(c);
  const moments = momentRows.map((m) => ({
    id: m.id, text: m.text, translation_zh: m.translationZh, location: m.location,
    created_at: m.createdAt.toISOString(),
    like_count: m.likeCount, user_liked: m.userLiked === 1,
    photo: addFile(
      `images/moments/moment-${m.id}${extFromKey(m.photoBlobKey, ".webp")}`,
      m.photoUrl, "moment-photo"),
    video: addFile(
      `video/moments/moment-${m.id}${extFromKey(m.videoBlobKey, ".mp4")}`,
      m.videoUrl, "moment-video"),
    video_poster: addFile(
      `images/moments/moment-${m.id}-poster${extFromKey(m.videoPosterBlobKey, ".jpg")}`,
      m.videoPosterUrl, "moment-video-poster"),
    comments: commentRows.filter((x) => x.momentId === m.id).map((x) => ({
      author: x.author, text: x.text, translation_zh: x.translationZh,
      created_at: x.createdAt.toISOString(),
    })),
  }));
  const messages = messageRows.map((m) => {
    let mediaPath: string | null = null;
    let posterPath: string | null = null;
    if (m.mediaType && m.mediaStatus === "ready" && m.mediaUrl) {
      const folder = m.mediaType === "voice" ? "audio"
        : m.mediaType === "video" ? "video" : "images/chat";
      const fallback = m.mediaType === "voice" ? ".mp3"
        : m.mediaType === "video" ? ".mp4" : ".jpg";
      mediaPath = addFile(
        `${folder}/message-${m.id}${extFromKey(m.mediaBlobKey, fallback)}`,
        m.mediaUrl, `chat-${m.mediaType}`);
      if (m.mediaPosterUrl) {
        posterPath = addFile(
          `images/chat/message-${m.id}-poster${extFromKey(m.mediaPosterBlobKey, ".jpg")}`,
          m.mediaPosterUrl, "chat-video-poster");
      }
    }
    return {
      id: m.id, role: m.role, text: m.text, translation_zh: m.translationZh,
      created_at: new Date(effectiveTime(m)).toISOString(),
      media_type: m.mediaType, media_status: m.mediaStatus,
      media_desc: m.mediaDesc,
      media_duration_sec: m.mediaDurationSec,
      media_path: mediaPath, media_poster_path: posterPath,
      rejected: m.rejected === 1,
    };
  });
  const voice = storedVoice(c);
  const sharedRows = await db.select().from(schema.sharedMemories)
    .where(eq(schema.sharedMemories.characterId, c.id))
    .orderBy(desc(schema.sharedMemories.createdAt),
      desc(schema.sharedMemories.id));
  const doc: Record<string, unknown> = {
    schema: "virtual-social-space/character-archive@1",
    exported_at: new Date().toISOString(),
    character: {
      id: c.id, name: c.name, age: c.age, gender: c.gender,
      city: c.city, country: c.country, occupation: c.occupation,
      intro: c.intro,
      intro_translation_zh: typeof profile.intro_translation_zh === "string" ? profile.intro_translation_zh : null,
      signature: c.signature,
      signature_translation_zh: typeof profile.signature_translation_zh === "string" ? profile.signature_translation_zh : null,
      tags: parseTags(c.tagsJson),
      created_at: c.createdAt.toISOString(),
      relationship: c.relationship,
      relationship_label: RELATIONSHIP_LABEL[c.relationship],
      affection: c.affection,
      blocked: c.blocked === 1,
      avatar_path: avatarPath,
      character_sheet_path: sheetPath,
    },
    appearance_anchor: c.appearance,
    language: {
      native_language: lang.native_language,
      native_language_code: lang.native_language_code,
      chinese_level: lang.chinese_level,
      chinese_level_label: CHINESE_LEVEL_LABEL[lang.chinese_level],
      background: lang.background,
      manual: lang.manual === true,
      voice_language: lang.chinese_level === "native_first" ? lang.native_language : "中文",
    },
    profile,
    state,
    voice: voice ? {
      voice_id: voice.voice_id, voice_name: voice.voice_name,
      description: voice.description, speed: voice.speed,
      manual: voice.manual === true,
      shared_note: voice.shared_note ?? null,
    } : null,
    affection_history: affectionHistory(c),
    memory_summary: c.memorySummary,
    important_memories: importantMemoriesOf(profile),
    // Shared memories: owner-synced real experiences outside the
    // app, newest first, each with its source platform.
    shared_memories: sharedRows.map((m) => ({
      id: m.id, content: m.content, source: m.source,
      created_at: m.createdAt.toISOString(),
    })),
    // Library catalog (id + topic only): the light index the
    // character sees in context; entries are fetched on demand.
    library_catalog: buildLibrary(
      c, sharedRows, [...momentRows].slice(-5).reverse())
      .map((e) => ({ id: e.id, topic: e.topic })),
    moments,
    messages,
    files: files.map((f) => ({ path: f.path.slice(prefix.length), kind: f.kind })),
  };
  return { doc, files };
}

function exportReadme(title: string, lines: string[]): string {
  return [
    `# ${title}`,
    "",
    "「慢慢来」角色档案导出包，AI 友好格式：JSON 文档 + 媒体文件，JSON 里以相对路径引用媒体。",
    "",
    ...lines,
    "",
    "## 目录说明",
    "",
    "- `character.json`：角色全部结构化资料（基本信息、语言设定 language：母语/中文水平档位/背景/语音语言、完整设定 profile、形象基准 appearance_anchor、音色 voice、好感度与变更记录、记忆摘要 memory_summary、重要记忆 important_memories、朋友圈 moments、完整聊天记录 messages；母语内容带 translation_zh 中文翻译，媒体以相对路径引用）",
    "- `images/avatar.*`：生活照/头像",
    "- `images/character-sheet.*`：四宫格设定图（正脸/侧脸/正面全身/背面全身，形象一致性参考）",
    "- `images/moments/`：朋友圈配图（及视频封面）",
    "- `video/moments/`：朋友圈视频（主人代角色同步的现实平台视频）",
    "- `images/chat/`：聊天照片与视频封面",
    "- `audio/`：聊天语音（mp3，transcript 见 messages 里的 media_desc/text）",
    "- `video/`：聊天视频",
    "",
    "重要记忆 important_memories 是角色单独保存的长期记忆，储存总量上限 100 条，满了后加入新记忆必须删除一条旧的（由角色按重要性/时效选择，删除日志在 profile.important_memory_deletions）；逐条带日期与分类（用户信息/约定承诺/重要事件/情绪节点/照片视频/其他）。",
    "共享记忆 shared_memories 是主人同步进来的、角色在应用外真实经历过的事（现实平台发帖刷帖、与主人在 Muse 的对话等），逐条带日期与来源 source，与重要记忆分开保存；两者与角色档案一起构成角色的资料库，聊天/主动消息/朋友圈时只带目录、需要时才翻阅对应条目，不全量注入上下文。",
    "",
  ].join("\n");
}

/* ---------------- create-a-friend draft （创造好友） ----------------
   The owner can hand-create a friend from a blank archive form:
   every field is editable, images uploadable, and an AI assistant
   fills/revises the draft in stages (core persona -> background ->
   sheet -> lifestyle photo) from a free-text description. On
   create, missing pieces complete through the normal generation
   pipeline; user-supplied values and images always win. */

const draftFieldsShape = {
  name: z.string().max(40).optional(),
  age: z.number().int().min(16).max(80).optional(),
  gender: z.enum(["女", "男"]).optional(),
  city: z.string().max(40).optional(),
  country: z.string().max(40).optional(),
  occupation: z.string().max(60).optional(),
  signature: z.string().max(120).optional(),
  intro: z.string().max(800).optional(),
  tags: z.array(z.string().max(30)).max(8).optional(),
  appearance: z.string().max(2000).optional(),
  personalitySeed: z.string().max(200).optional(),
  background: z.string().max(3000).optional(),
  personalityDetail: z.string().max(2000).optional(),
  habits: z.string().max(2000).optional(),
  likes: z.string().max(1000).optional(),
  dislikes: z.string().max(1000).optional(),
  speakingStyle: z.string().max(1000).optional(),
  chatStyleMode: z.enum(["burst", "balanced", "longform", "terse"]).optional(),
  chatStyleDescription: z.string().max(1000).optional(),
  catchphrase: z.string().max(120).optional(),
  voiceDescription: z.string().max(400).optional(),
  currentState: z.string().max(800).optional(),
  recentPlan: z.string().max(800).optional(),
  rhythm: z.string().max(200).optional(),
  postStyle: z.string().max(200).optional(),
  worry: z.string().max(200).optional(),
  nativeLanguage: z.string().max(40).optional(),
  chineseLevel: z.enum(["native", "fluent", "halting", "native_first"]).optional(),
  languageBackground: z.string().max(500).optional(),
  introTranslationZh: z.string().max(800).optional(),
  signatureTranslationZh: z.string().max(200).optional(),
  // How they relate to the user, in their own setting doc. Fixed to
  // the stranger origin at creation; editable when 修改档案.
  relationshipToUser: z.string().max(500).optional(),
};
const draftFields = z.object(draftFieldsShape);
type DraftFields = z.infer<typeof draftFields>;

const draftCoreGen = z.object({
  name: z.string(), age: z.number(), gender: z.enum(["女", "男"]),
  city: z.string(), country: z.string(), occupation: z.string(),
  signature: z.string(), signature_translation_zh: z.string().nullable(),
  intro: z.string(), intro_translation_zh: z.string().nullable(),
  tags: z.array(z.string()),
  appearance: z.string(), personality_seed: z.string(),
  native_language: z.string(),
  chinese_level: z.enum(["native", "fluent", "halting", "native_first"]),
});
const draftBackgroundGen = z.object({
  background: z.string(), personality_detail: z.string(),
  habits: z.string(), likes: z.string(), dislikes: z.string(),
  speaking_style: z.string(),
  chat_style_mode: z.enum(["burst", "balanced", "longform", "terse"]),
  chat_style_description: z.string(), catchphrase: z.string(),
  voice_description: z.string(), current_state: z.string(),
  recent_plan: z.string(), rhythm: z.string(), post_style: z.string(),
  worry: z.string(), initial_affection: z.number(),
  first_impression: z.string(), language_background: z.string(),
  // Only when the owner's description explicitly sets a relationship
  // with them （主仆/情侣/朋友/死党…); otherwise null = stranger.
  relationship: relationshipShape.nullable(),
});

function draftSummary(draft: DraftFields): string {
  const entries = Object.entries(draft)
    .filter(([, v]) => v !== undefined && v !== ""
      && !(Array.isArray(v) && v.length === 0));
  return entries.length
    ? JSON.stringify(Object.fromEntries(entries), null, 2)
    : "（还是空白档案）";
}

/* ---------------- actions ---------------- */

/* ---------------- durable creation jobs （创造好友后台任务） ----------------
   Clicking 创造角色 persists the full draft as a creation_jobs row
   first (startCreationJob returns in well under a second), then
   generation runs as a claimable background job the client drives
   (processCreationJobs) — the same client-driven pattern as pending
   applications and pool refill. Leaving the page, switching tabs or
   closing the app loses nothing: the job is still there on return,
   a stale "running" claim (tab closed mid-generation) is reclaimed
   after 6 minutes, failures auto-retry twice and then surface with
   the draft intact for one-tap retry or restore-to-form. */

const createCharacterArgs = z.object({
  draft: draftFields,
  affection: z.number().min(0).max(999).optional(),
  relationship: relationshipShape.optional(),
  firstImpression: z.string().max(200).optional(),
  voiceId: z.string().max(120).optional(),
  voiceSpeed: z.number().int().min(80).max(120).optional(),
  avatarUrl: z.string().max(500).optional(),
  avatarBlobKey: z.string().max(300).optional(),
  sheetUrl: z.string().max(500).optional(),
  sheetBlobKey: z.string().max(300).optional(),
});
type CreateCharacterArgs = z.infer<typeof createCharacterArgs>;

/** The actual creation: complete blanks through the normal pipeline
    (one long inference call, typically 1-3 minutes), owner-filled
    values and images always win, then insert + apply owner-set
    affection/relationship/voice/sheet. */
async function runCreation(
  ctx: Ctx,
  args: CreateCharacterArgs,
  onStage?: (stage: string) => Promise<void>,
): Promise<{ characterId: number; name: string }> {
  const d = args.draft;
  const db = ctx.db<typeof schema>();
  const chars = await db.select().from(schema.characters);
  const avoidOccupations = new Set(chars.map((c) => c.occupation));
  const fallback = makeSeed(false, avoidOccupations);
  const seed: Seed = {
    age: d.age ?? fallback.age,
    gender: d.gender ?? fallback.gender,
    city: d.city?.trim() || fallback.city,
    country: d.country?.trim() || "中国",
    occupation: d.occupation?.trim() || fallback.occupation,
    personality: d.personalitySeed?.trim() || fallback.personality,
    rhythm: d.rhythm?.trim() || fallback.rhythm,
    postStyle: d.postStyle?.trim() || fallback.postStyle,
    worry: d.worry?.trim() || fallback.worry,
    chatStyleMode: d.chatStyleMode
      ?? sampleChatStyleMode(d.personalitySeed ?? fallback.personality, d.occupation ?? fallback.occupation, d.age ?? fallback.age),
    language: makeLanguageProfile(
      d.country?.trim() || "中国",
      d.occupation?.trim() || fallback.occupation,
      d.age ?? fallback.age,
      d.chineseLevel, d.languageBackground, d.nativeLanguage),
  };
  // Complete whatever the owner left blank through the normal
  // pipeline, with their filled values pinned as constraints.
  await onStage?.("正在补齐设定、朋友圈和音色（通常 1-3 分钟）…");
  const people = await generateProfiles(ctx, [seed], "3-4");
  const generated = people[0];
  if (!generated) throw new Error("创造没成功，再试一次");
  const pickText = (mine: string | undefined, gen: string) =>
    mine?.trim() ? mine.trim() : gen;
  const profile: ProfileGen = {
    ...generated,
    name: pickText(d.name, generated.name),
    signature: pickText(d.signature, generated.signature),
    signature_translation_zh: d.signatureTranslationZh?.trim()
      || generated.signature_translation_zh,
    intro: pickText(d.intro, generated.intro),
    intro_translation_zh: d.introTranslationZh?.trim()
      || generated.intro_translation_zh,
    language_background: d.languageBackground?.trim()
      || generated.language_background,
    tags: d.tags && d.tags.length > 0 ? d.tags.slice(0, 5) : generated.tags,
    appearance: pickText(d.appearance, generated.appearance),
    background: pickText(d.background, generated.background),
    personality_detail: pickText(d.personalityDetail, generated.personality_detail),
    habits: pickText(d.habits, generated.habits),
    likes: pickText(d.likes, generated.likes),
    dislikes: pickText(d.dislikes, generated.dislikes),
    speaking_style: pickText(d.speakingStyle, generated.speaking_style),
    chat_style_description: pickText(d.chatStyleDescription, generated.chat_style_description),
    catchphrase: pickText(d.catchphrase, generated.catchphrase),
    current_state: pickText(d.currentState, generated.current_state),
    recent_plan: pickText(d.recentPlan, generated.recent_plan),
    voice_description: pickText(d.voiceDescription, generated.voice_description),
    initial_affection: args.affection ?? generated.initial_affection,
    first_impression: args.firstImpression?.trim() || generated.first_impression,
  };
  await onStage?.("设定补齐了，正在加入好友列表…");
  const row = await insertCharacter(
    ctx, seed, profile,
    args.avatarUrl?.trim() || null,
    args.avatarBlobKey?.trim() || null,
  );
  // Owner-set affection/relationship are exact (insertCharacter
  // jitters the model-judged stranger value); owner-picked voice
  // and sheet stick. A preset relationship (e.g. 主仆） starts
  // with a fitting affection unless the owner set one.
  const patch: Partial<typeof schema.characters.$inferInsert> = {};
  const stored = parseProfile(row);
  let profileDirty = false;
  const relationship = args.relationship ?? "stranger";
  if (args.affection !== undefined || relationship !== "stranger") {
    const floor: Record<Relationship, number> = {
      stranger: 5, acquaintance: 20, friend: 60, bestie: 110,
      lover: 80, ex: 15, master_servant: 80,
    };
    const value = clampAffection(args.affection !== undefined
      ? args.affection : floor[relationship]);
    patch.affection = value;
    patch.relationship = relationship;
    patch.blocked = value <= 0 ? 1 : 0;
    stored.affection = {
      value, relationship, blocked: value <= 0,
      updated_at: new Date().toISOString(),
    };
    stored.affection_history = [{
      at: new Date().toISOString(), delta: value, value,
      reason: relationship === "stranger"
        ? `第一印象：${profile.first_impression}`
        : `创造好友时设定关系为${RELATIONSHIP_LABEL[relationship]}${relationship === "master_servant" ? "，对主人言出必从" : ""}：${profile.first_impression}`,
    }];
    stored.relationship_to_user = d.relationshipToUser?.trim()
      || RELATIONSHIP_DEFAULT_TEXT[relationship];
    profileDirty = true;
  } else if (d.relationshipToUser?.trim()) {
    stored.relationship_to_user = d.relationshipToUser.trim();
    profileDirty = true;
  }
  if (args.voiceId) {
    const entry = VOICE_CATALOG.find((v) => v.id === args.voiceId);
    if (entry && entry.gender === row.gender) {
      const coHolders = chars.filter(
        (x) => storedVoice(x)?.voice_id === entry.id);
      const speed = args.voiceSpeed ?? 100;
      stored.voice = {
        voice_id: entry.id, voice_name: entry.name,
        description: profile.voice_description || entry.desc,
        speed, manual: true, changed_at: new Date().toISOString(),
        ...(coHolders.length > 0 ? {
          shared_note: `这是主人在档案里手动选定的音色「${entry.name}」，与另外 ${coHolders.length} 位好友（${coHolders.map((x) => x.name).join("、")}）相同；语速保持手动设定（本人 ${speed}，同音色好友 ${coHolders.map((x) => storedVoice(x)?.speed ?? 100).join("/")}）。`,
        } : {}),
      } satisfies VoiceProfile;
      profileDirty = true;
    }
  }
  if (args.sheetBlobKey?.trim() && args.sheetUrl?.trim()) {
    patch.sheetBlobKey = args.sheetBlobKey.trim();
    patch.sheetUrl = args.sheetUrl.trim();
    stored.character_sheet = {
      blob_key: patch.sheetBlobKey, url: patch.sheetUrl,
      created_at: new Date().toISOString(),
    };
    profileDirty = true;
  }
  stored.created_by_owner = true;
  profileDirty = true;
  if (profileDirty) patch.profileJson = JSON.stringify(stored);
  if (Object.keys(patch).length > 0) {
    await db.update(schema.characters).set(patch)
      .where(eq(schema.characters.id, row.id));
  }
  ctx.invalidateQueries();
  return { characterId: row.id, name: row.name };
}

export const Actions = {
  getHome: defineAction({
    description: "读取首页全部数据：设置、好友、朋友圈动态、好友申请、待选卡片池。",
    request: z.object({}),
    response: z.object({
      bootstrapped: z.boolean(),
      // Whether the viewer owns this space; owner-only surfaces
      // (settings toggles, character archive) key off this.
      isOwner: z.boolean(),
      settings: z.object({
        foreignFriends: z.boolean(), proactive: z.number(), nickname: z.string(),
        manualAffection: z.boolean(),
        // Masked to false for collaborators: the archive entry must
        // not exist for them even when the owner left it on.
        showArchive: z.boolean(),
        // "" = recommend any gender, "男"/"女" = only that gender.
        recommendGender: z.string(),
        // Cards per new-friend batch (1-30, default 10).
        friendBatchSize: z.number(),
      }),
      friends: z.array(friendShape),
      moments: z.array(momentShape),
      applications: z.array(applicationShape),
      pool: z.array(cardShape),
      poolPhotoReady: z.number(),
      poolPreparing: z.number(),
      unreadCommentReplies: z.number(),
      sheetsMissing: z.number(),
    }),
    async handler(ctx) {
      // getHome is the app's one big read and used to run ~15
      // queries strictly in series; with every mutation refetching
      // it, that serial chain was the ~1s button lag. Independent
      // reads now run in parallel and select only needed columns.
      await Promise.all([resolveAndCleanup(ctx), promoteReadyCards(ctx)]);
      const db = ctx.db<typeof schema>();
      const [s, chars, hidden, momentRowsRaw, apps, poolRows, preparingRows, unreadRows] =
        await Promise.all([
          getSettings(ctx),
          db.select({
            id: schema.characters.id, blocked: schema.characters.blocked,
            sheetBlobKey: schema.characters.sheetBlobKey,
          }).from(schema.characters),
          hiddenCharacterIds(ctx),
          db.select().from(schema.moments)
            .orderBy(desc(schema.moments.createdAt)).limit(120),
          db.select().from(schema.applications)
            .orderBy(desc(schema.applications.id)).limit(30),
          db.select().from(schema.cards)
            .where(eq(schema.cards.status, "pool")).orderBy(asc(schema.cards.id)),
          db.select({ gender: schema.cards.gender }).from(schema.cards)
            .where(eq(schema.cards.status, "preparing")),
          db.select({ momentId: schema.comments.momentId }).from(schema.comments)
            .where(and(eq(schema.comments.author, "character"), eq(schema.comments.isRead, 0))),
        ]);
      // Blocked friends' moments are invisible; still-pending
      // friends do not exist yet as far as the user knows.
      const invisible = new Set([
        ...chars.filter((c) => c.blocked === 1).map((c) => c.id),
        ...hidden,
      ]);
      const momentRows = momentRowsRaw
        .filter((m) => !invisible.has(m.characterId)).slice(0, 80);
      // Gender-limited recommendations: non-matching cards never
      // show (they are archived on setting change / refill).
      const genderOk = (g: string) =>
        !s.recommendGender || g === s.recommendGender;
      const batchSize = friendBatchSizeOf(s);
      // One batch is what the deck shows. Ready cards beyond the
      // batch (e.g. after the owner lowers it) stay as reserve and
      // slide in as cards are consumed — never discarded.
      const pool = poolRows
        .filter((c) => genderOk(c.gender))
        .slice(0, batchSize);
      const preparing = preparingRows
        .filter((c) => genderOk(c.gender));
      const visibleMomentIds = new Set(momentRows.map((m) => m.id));
      const unreadReplies = unreadRows
        .filter((c) => visibleMomentIds.has(c.momentId));
      const isOwner = ctx.viewer?.isOwner === true;
      const [friends, moments] = await Promise.all([
        friendViews(ctx, s.manualAffection === 1, hidden),
        momentViews(ctx, momentRows),
      ]);
      return {
        bootstrapped: s.bootstrapped === 1,
        isOwner,
        settings: {
          foreignFriends: s.foreignFriends === 1, proactive: proactiveFreqOf(s),
          nickname: s.nickname, manualAffection: s.manualAffection === 1,
          showArchive: isOwner && s.showArchive === 1,
          recommendGender: s.recommendGender,
          friendBatchSize: friendBatchSizeOf(s),
        },
        friends,
        moments,
        applications: apps.map((a) => ({
          id: a.id, name: a.name, city: a.city, photoUrl: a.photoUrl, status: a.status,
          characterId: a.characterId, error: a.error,
          kind: a.kind, message: a.message,
          createdAt: a.createdAt.toISOString(), resolvedAt: a.resolvedAt?.toISOString() ?? null,
        })),
        pool: pool.map((c) => {
          let introTranslation: string | null = null;
          let lang = makeLanguageProfile(c.country, c.occupation, c.age);
          try {
            const sk = JSON.parse(c.skeletonJson) as {
              seed?: Seed; intro_translation_zh?: string | null;
            };
            introTranslation = sk.intro_translation_zh?.trim() || null;
            if (sk.seed?.language) lang = sk.seed.language;
          } catch { /* legacy card without language seed */ }
          return {
            id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
            occupation: c.occupation, intro: c.intro, introTranslation,
            language: {
              nativeLanguage: lang.native_language,
              chineseLevel: lang.chinese_level,
              levelLabel: CHINESE_LEVEL_LABEL[lang.chinese_level],
            },
            tags: parseTags(c.tagsJson), photoUrl: c.photoUrl,
          };
        }),
        poolPhotoReady: pool.filter((c) => c.photoUrl).length,
        poolPreparing: Math.min(preparing.length, Math.max(0, batchSize - pool.length)),
        unreadCommentReplies: unreadReplies.length,
        sheetsMissing: chars.filter((c) => !c.sheetBlobKey && !hidden.has(c.id)).length,
      };
    },
  }),

  bootstrap: defineAction({
    description: "首次打开时生成 5 位国内好友及其朋友圈动态（原子认领，只执行一次；已生成过则直接返回，删光好友也不会重新生成）。",
    request: z.object({}),
    response: z.object({ ok: z.boolean(), created: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await getSettings(ctx);
      // Atomic claim, so concurrent first opens generate exactly
      // once: bootstrapped 0 = not yet generated, 2 = a generation
      // is in flight (claimed), 1 = done. Only the request whose
      // conditional update flips 0 -> 2 generates; everyone else —
      // including every later open, even after all friends are
      // deleted — returns immediately. lastVisitAt doubles as the
      // claim stamp while claimed (catch-up/proactive only run once
      // bootstrapped is 1, and success restamps it anyway): a claim
      // older than the stale window belongs to a crashed generation
      // and may be reclaimed. The stamp also identifies *our* claim,
      // so a rollback can never release someone else's.
      let claimStamp = new Date();
      const staleBefore = new Date(claimStamp.getTime() - BOOTSTRAP_CLAIM_STALE_MS);
      const claimed = await db.update(schema.settings)
        .set({ bootstrapped: 2, lastVisitAt: claimStamp })
        .where(and(
          eq(schema.settings.id, 1),
          or(
            eq(schema.settings.bootstrapped, 0),
            and(
              eq(schema.settings.bootstrapped, 2),
              or(
                isNull(schema.settings.lastVisitAt),
                lt(schema.settings.lastVisitAt, staleBefore),
              ),
            ),
          ),
        ))
        .returning({ id: schema.settings.id });
      if (claimed.length === 0) return { ok: true, created: 0 };
      const ownClaim = () => and(
        eq(schema.settings.id, 1),
        eq(schema.settings.bootstrapped, 2),
        eq(schema.settings.lastVisitAt, claimStamp),
      );
      const createdIds: number[] = [];
      const removeCreated = async () => {
        if (createdIds.length === 0) return;
        await db.delete(schema.comments)
          .where(inArray(schema.comments.characterId, createdIds));
        await db.delete(schema.messages)
          .where(inArray(schema.messages.characterId, createdIds));
        await db.delete(schema.moments)
          .where(inArray(schema.moments.characterId, createdIds));
        await db.delete(schema.characters)
          .where(inArray(schema.characters.id, createdIds));
      };
      try {
        const avoid = new Set<string>();
        const seeds = Array.from({ length: 5 }, () => makeSeed(false, avoid));
        // balance genders roughly for the first five
        seeds.forEach((seed, i) => { seed.gender = i % 2 === 0 ? "女" : "男"; });
        if (Math.random() < 0.5 && seeds[4]) seeds[4].gender = "女";
        const people = await generateProfiles(ctx, seeds, "2-3");
        // Restamp the claim before inserting, so a slow generation
        // is never mistaken for a crashed one; if the stamp no
        // longer matches, our claim was superseded (reset / stale
        // reclaim) and this run must not insert anything.
        const restamp = new Date();
        const refreshed = await db.update(schema.settings)
          .set({ lastVisitAt: restamp })
          .where(ownClaim())
          .returning({ id: schema.settings.id });
        if (refreshed.length === 0) return { ok: true, created: 0 };
        claimStamp = restamp;
        for (const p of people) {
          const seed = seeds[p.seed_index] ?? seeds[createdIds.length];
          if (!seed) continue;
          const row = await insertCharacter(ctx, seed, p, null, null);
          createdIds.push(row.id);
        }
        if (createdIds.length === 0) throw new Error("好友生成失败，请重试");
      } catch (e) {
        // Roll back partial friends and release the claim so the
        // next open (or the retry button) can generate cleanly.
        await removeCreated().catch(() => undefined);
        await db.update(schema.settings)
          .set({ bootstrapped: 0 })
          .where(ownClaim())
          .catch(() => undefined);
        throw e;
      }
      const finished = await db.update(schema.settings)
        .set({ bootstrapped: 1, lastVisitAt: new Date() })
        .where(ownClaim())
        .returning({ id: schema.settings.id });
      if (finished.length === 0) {
        // Superseded mid-insert (e.g. resetAll): undo our inserts
        // and leave the state to whoever owns it now.
        await removeCreated().catch(() => undefined);
        return { ok: true, created: 0 };
      }
      ctx.invalidateQueries();
      return { ok: true, created: createdIds.length };
    },
  }),

  refillPool: defineAction({
    description: "在后台把待选好友卡片补向设置的新好友批次数量（默认 10 张，1-30 可调）：新卡先进入准备中，资料与生活照全部齐全后才加入卡片池。",
    request: z.object({}),
    response: z.object({ poolCount: z.number(), preparingCount: z.number(), added: z.number(), targetCount: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      await promoteReadyCards(ctx);
      // Replace cards that no longer match the recommended gender.
      if (s.recommendGender) {
        const stale = (await db.select().from(schema.cards)
          .where(inArray(schema.cards.status, ["pool", "preparing"])))
          .filter((c) => c.gender !== s.recommendGender);
        for (const card of stale) await archiveCard(ctx, card.id);
      }
      const pool = await db.select().from(schema.cards).where(eq(schema.cards.status, "pool"));
      const preparing = await db.select().from(schema.cards).where(eq(schema.cards.status, "preparing"));
      const target = friendBatchSizeOf(s);
      const total = pool.length + preparing.length;
      // Reserve cards beyond a lowered batch count toward the
      // target, so nothing new generates until the reserve drains.
      if (total >= target) return { poolCount: Math.min(pool.length, target), preparingCount: preparing.length, added: 0, targetCount: target };
      const batch = Math.min(5, target - total);
      const friends = await db.select().from(schema.characters);
      const archived = await db.select().from(schema.cards).where(eq(schema.cards.status, "archived"));
      const avoid = new Set<string>([
        ...friends.map((f) => f.occupation),
        ...pool.map((c) => c.occupation),
        ...preparing.map((c) => c.occupation),
      ]);
      const seeds = Array.from({ length: batch }, () =>
        makeSeed(
          s.foreignFriends === 1 && Math.random() < 0.18, avoid,
          s.recommendGender || undefined));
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

每人输出：seed_index、name、intro（公开简介1-2句，有生活气息，能看出性格，按种子语言设定写）、intro_translation_zh（简介主要是母语时给简体中文翻译，否则 null）、tags（3-4个兴趣标签，按种子语言设定写）、appearance（形象基准，足够具体，中文写）、photo_scene（生活照场景：这个人在自己城市的日常场景里做什么、穿什么，谁拍的——自拍、对镜或朋友随手抓拍，写清现场光线；拍法按种子性格、发动态风格与职业动态调整：精致修图/爱晒图/形象相关职业的人可以写美颜修图、构图光线讲究，佛系随和/不讲究的人更随手、构图曝光更随意，普通人手机直出随手拍；环境干净整洁有序、光线舒适、人物状态好看，真实感只来自画质和拍摄方式，不写杂物、没收拾的角落这类脏乱细节；是手机日常照，不要写成写真或摄影作品，中文写）。`,
        {
          schema: z.object({
            people: z.array(z.object({
              seed_index: z.number(), name: z.string(), intro: z.string(),
              intro_translation_zh: z.string().nullable(),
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
          skeletonJson: JSON.stringify({
            seed, photo_scene: person.photo_scene,
            intro_translation_zh: person.intro_translation_zh?.trim() || null,
          }),
          status: "preparing",
        });
        added++;
      }
      ctx.invalidateQueries();
      return { poolCount: Math.min(pool.length, target), preparingCount: preparing.length + added, added, targetCount: target };
    },
  }),

  ensurePhotos: defineAction({
    description: "并行生成最多 3 张尚缺的照片（好友头像优先，其次卡片生活照、动态配图），供空闲时补齐。",
    request: z.object({}),
    response: z.object({ done: z.string().nullable(), remaining: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      await promoteReadyCards(ctx);
      const s = await getSettings(ctx);
      const chars = await db.select().from(schema.characters);
      const pool = (await db.select().from(schema.cards)
        .where(inArray(schema.cards.status, ["pool", "preparing"])))
        .filter((c) => !s.recommendGender || c.gender === s.recommendGender);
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
      type Job = { kind: string; run: () => Promise<void> };
      const jobs: Job[] = [];
      const momentJob = (m: typeof schema.moments.$inferSelect): Job => ({ kind: "moment", run: async () => {
        const owner = chars.find((x) => x.id === m.characterId);
        const media = await ctx.tool.generate_media(
          momentPhotoPrompt(m, owner),
          { orientation: "landscape" });
        await db.update(schema.moments).set({ photoUrl: media.url, photoBlobKey: media.blobKey }).where(eq(schema.moments.id, m.id));
      }});
      for (const m of missingLiveMoment) jobs.push(momentJob(m));
      for (const c of missingAvatar) {
        jobs.push({ kind: "avatar", run: async () => {
          const seed = seedOf(c);
          const hint = `${String(seed.personality ?? "")} ${String(seed.postStyle ?? "")} ${c.occupation}`;
          const media = await ctx.tool.generate_media(
            avatarPromptFor(hint,
              `${c.age}岁${c.gender}性，住在${c.city}，职业${c.occupation}`,
              appearanceLock(c), c.city),
            { orientation: "portrait" });
          await db.update(schema.characters).set({ avatarUrl: media.url, avatarBlobKey: media.blobKey }).where(eq(schema.characters.id, c.id));
        }});
      }
      for (const card of missingCard) {
        jobs.push({ kind: "card", run: async () => {
          let scene = "";
          let tier: PhotoTier = "ordinary";
          try {
            const skeleton = JSON.parse(card.skeletonJson) as {
              photo_scene?: string;
              seed?: { personality?: string; postStyle?: string; occupation?: string };
            };
            scene = skeleton.photo_scene ?? "";
            tier = photoTierOf(
              `${skeleton.seed?.personality ?? ""} ${skeleton.seed?.postStyle ?? ""} ${skeleton.seed?.occupation ?? card.occupation} ${card.tagsJson}`);
          } catch { /* ordinary default */ }
          const media = await ctx.tool.generate_media(
            `${photoStyleFor(photoKindOf(scene, true), tier, scene, "card")}人物生活照，主角是${card.age}岁${card.gender}性，住在${card.country}${card.city}，职业${card.occupation}。形象基准（必须严格一致）：${card.appearance}。场景：${scene || `在${card.city}的日常生活中`}。`,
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
      // The client's idle loop sees the visible pool below the
      // batch size and replenishes in the background; a reserve
      // card (or a newly completed one) slides in meanwhile.
      const s = await getSettings(ctx);
      return { ok: true, poolCount: Math.min(pool.length, friendBatchSizeOf(s)), preparingCount: preparing.length };
    },
  }),

  applyFriend: defineAction({
    description: "向一张卡片发起好友申请：先显示待对方通过，等待时长按对方作息抽取，接受与拒绝时序无区别；通过后好友才出现。",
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
      // The decision is made now but revealed only after a wait
      // sampled the same way for accept and reject, so "待对方通过"
      // carries no information about the outcome. An accepted
      // profile generates in the background during the wait
      // (processApplications) and the friend stays hidden until
      // the application flips.
      const rejected = Math.random() < 0.05;
      const [app] = await db.insert(schema.applications).values({
        cardId: card.id, name: card.name, city: card.city, photoUrl: card.photoUrl,
        status: "pending", decision: rejected ? "reject" : "accept",
        resolveAt: applicationResolveAt(card),
      }).returning();
      if (!app) throw new Error("申请发送失败");
      await db.update(schema.cards).set({ status: "applied" }).where(eq(schema.cards.id, card.id));
      ctx.invalidateQueries();
      return { applicationId: app.id, status: "pending" as const, characterId: null };
    },
  }),

  processApplications: defineAction({
    description: "后台处理待通过的好友申请：为将通过的申请生成完整资料（等待期内完成），到点翻成通过；客户端在有待处理申请时调用。",
    request: z.object({}),
    response: z.object({ processed: z.number(), pending: z.number() }),
    async handler(ctx) {
      await resolveAndCleanup(ctx);
      const db = ctx.db<typeof schema>();
      const pending = await db.select().from(schema.applications)
        .where(eq(schema.applications.status, "pending"))
        .orderBy(asc(schema.applications.id));
      let processed = 0;
      for (const app of pending) {
        if (processed >= 2) break;
        if (app.kind !== "card" || app.decision !== "accept" || app.characterId) continue;
        const [card] = await db.select().from(schema.cards)
          .where(eq(schema.cards.id, app.cardId));
        if (!card) continue;
        const done = await generateAccept(ctx, app, card);
        if (done) processed++;
      }
      await resolveAndCleanup(ctx);
      const still = await db.select().from(schema.applications)
        .where(eq(schema.applications.status, "pending"));
      return { processed, pending: still.length };
    },
  }),

  retryApplication: defineAction({
    description: "重试一个生成失败的好友申请：重新进入待对方通过，后台生成资料。",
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
      await db.update(schema.applications).set({
        status: "pending", error: null, generatingAt: null,
        resolveAt: new Date(Date.now() + (25 + Math.random() * 75) * 1000),
      }).where(eq(schema.applications.id, app.id));
      ctx.invalidateQueries();
      return { applicationId: app.id, status: "pending" as const, characterId: null };
    },
  }),

  getChat: defineAction({
    description: "读取与一位好友的聊天记录（只含已送达消息）、对方是否正在输入/休息、关系与拉黑状态；逐条送达期间客户端轮询本动作。",
    request: z.object({
      characterId: z.number().int().positive(),
      // False while the user is scrolled up reading history: new
      // messages must not be marked read behind their back.
      markRead: z.boolean().optional(),
    }),
    response: z.object({
      messages: z.array(z.object({
        id: z.number(), role: z.enum(["user", "character"]), text: z.string(),
        translationZh: z.string().nullable(), createdAt: z.string(),
        mediaType: z.enum(["image", "video", "voice"]).nullable(),
        mediaUrl: z.string().nullable(),
        mediaPosterUrl: z.string().nullable(),
        mediaDesc: z.string(),
        mediaStatus: z.enum(["ready", "pending", "failed"]),
        mediaDurationSec: z.number().nullable(),
        rejected: z.boolean(),
      })),
      typing: z.boolean(),
      nextDeliverAt: z.string().nullable(),
      blocked: z.boolean(),
      relationship: relationshipShape,
      awayReason: z.string().nullable(),
      replyDueAt: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const nowMs = Date.now();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (c) {
        await ensureAffection(ctx, [c]);
        // Bubbles have landed: commit the plan's memory/affection.
        await commitPendingPlan(ctx, c);
      }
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
      // A scheduled later reply (asleep/busy) is not typing.
      const generating = !!c?.replyLockToken && !!c.replyLockAt
        && nowMs - c.replyLockAt.getTime() < REPLY_LOCK_STALE_MS;
      if (args.markRead !== false) {
        await db.update(schema.messages).set({ isRead: 1 })
          .where(and(
            eq(schema.messages.characterId, args.characterId),
            eq(schema.messages.isRead, 0),
            or(isNull(schema.messages.deliverAt), lte(schema.messages.deliverAt, new Date(nowMs))),
          ));
      }
      const away = c?.replyDueAt && c.replyDueAt.getTime() > nowMs
        ? c.replyAwayReason : null;
      return {
        messages: delivered.map((m) => ({
          id: m.id, role: m.role, text: m.text,
          createdAt: new Date(effectiveTime(m)).toISOString(),
          mediaType: m.mediaType, mediaUrl: m.mediaUrl,
          mediaPosterUrl: m.mediaPosterUrl, mediaDesc: m.mediaDesc,
          mediaStatus: m.mediaStatus,
          mediaDurationSec: m.mediaDurationSec,
          translationZh: m.translationZh,
          rejected: m.rejected === 1,
        })),
        typing: undelivered.length > 0 || generating,
        nextDeliverAt,
        blocked: c?.blocked === 1,
        relationship: c?.relationship ?? "stranger",
        awayReason: away,
        replyDueAt: away ? c?.replyDueAt?.toISOString() ?? null : null,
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
      delayed: z.boolean(),
      replyDueAt: z.string().nullable(),
      awayReason: z.string().nullable(),
      blocked: z.boolean(),
      relationship: relationshipShape,
      rejected: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      if (c.blocked === 1) {
        // Refused: the bubble stays on the user's side with the
        // rejected mark; it never reaches the character.
        await db.insert(schema.messages).values({
          characterId: c.id, role: "user", text: args.text, rejected: 1,
        });
        ctx.invalidateQueries();
        return {
          replies: [], mediaSent: false, queued: false, failed: false,
          delayed: false, replyDueAt: null, awayReason: null,
          blocked: true, relationship: c.relationship, rejected: true,
        };
      }
      // Stored immediately, before any generation: the user can keep
      // sending while the friend thinks/types, and nothing is lost.
      await db.insert(schema.messages).values({ characterId: c.id, role: "user", text: args.text });
      ctx.invalidateQueries();
      const result = await runChatReply(ctx, c, { latestText: args.text });
      return { ...result, rejected: false };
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
      rejected: z.boolean(), delayed: z.boolean(), blocked: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters).where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      if (c.blocked === 1) {
        // Refused like a text: keep a marked bubble, store no file.
        await db.insert(schema.messages).values({
          characterId: c.id, role: "user", text: args.caption ?? "",
          mediaType: args.mediaType, mediaStatus: "failed", rejected: 1,
          mediaDesc: args.mediaType === "video" ? "一段视频" : "一张照片",
        });
        ctx.invalidateQueries();
        return {
          ok: true, replied: false, mediaSent: false, queued: false,
          rejected: true, delayed: false, blocked: true,
        };
      }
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
        latestText: args.caption ?? "",
      });
      return {
        ok: true,
        replied: !result.queued && !result.failed && !result.delayed,
        mediaSent: result.mediaSent,
        queued: result.queued,
        rejected: false,
        delayed: result.delayed,
        blocked: result.blocked,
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

  sendUserVoice: defineAction({
    description: "在聊天里给好友发送一条语音（录音文件+时长+转写文字），好友能听懂内容并按人设与好感度回应；被拉黑时语音同样被拒收。",
    request: z.object({
      characterId: z.number().int().positive(),
      dataBase64: z.string().min(1).max(8_000_000),
      mimeType: z.string().min(1).max(100),
      durationSec: z.number().min(0.3).max(120),
      transcript: z.string().trim().max(1000).optional(),
    }),
    response: z.object({
      ok: z.boolean(), replied: z.boolean(), queued: z.boolean(),
      rejected: z.boolean(), delayed: z.boolean(), blocked: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      const transcript = args.transcript?.trim() ?? "";
      if (c.blocked === 1) {
        await db.insert(schema.messages).values({
          characterId: c.id, role: "user", text: transcript,
          mediaType: "voice", mediaDesc: transcript,
          mediaStatus: "failed", mediaDurationSec: args.durationSec,
          rejected: 1,
        });
        ctx.invalidateQueries();
        return {
          ok: true, replied: false, queued: false,
          rejected: true, delayed: false, blocked: true,
        };
      }
      const allowed = [
        "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg",
        "audio/wav", "audio/x-wav", "audio/aac",
      ];
      const baseMime = args.mimeType.split(";")[0]?.trim() ?? "";
      if (!allowed.includes(baseMime)) {
        throw new Error("这段语音格式不支持，换个方式发吧");
      }
      const ext = baseMime === "audio/mp4" ? "m4a"
        : baseMime === "audio/mpeg" ? "mp3"
        : baseMime === "audio/ogg" ? "ogg"
        : baseMime.includes("wav") ? "wav" : "webm";
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const key = `chat-voice/${c.id}/user-${stamp}.${ext}`;
      await ctx.blobs.put(key, base64ToBytes(args.dataBase64), { contentType: baseMime });
      const url = await ctx.blobs.getUrl(key);
      await db.insert(schema.messages).values({
        characterId: c.id, role: "user", text: transcript,
        mediaType: "voice", mediaUrl: url, mediaBlobKey: key,
        mediaDesc: transcript, mediaStatus: "ready",
        mediaDurationSec: args.durationSec,
      });
      ctx.invalidateQueries();
      const result = await runChatReply(ctx, c, { latestText: transcript });
      return {
        ok: true,
        replied: !result.queued && !result.failed && !result.delayed,
        queued: result.queued,
        rejected: false,
        delayed: result.delayed,
        blocked: result.blocked,
      };
    },
  }),

  saveGeneratedChatVoice: defineAction({
    description: "回填好友语音消息的合成结果（后台合成任务调用）：成功存入音频，失败保留文字并可重发。",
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
      const [m] = await db.select().from(schema.messages)
        .where(eq(schema.messages.id, args.messageId));
      if (!m || m.mediaType !== "voice" || m.mediaStatus !== "pending") {
        return { ok: false };
      }
      if (!m.mediaCallbackToken || args.token !== m.mediaCallbackToken) {
        return { ok: false };
      }
      if (args.failed || !args.file) {
        await db.update(schema.messages)
          .set({ mediaStatus: "failed", mediaCallbackToken: null })
          .where(eq(schema.messages.id, m.id));
        ctx.invalidateQueries();
        return { ok: true };
      }
      const dataBase64 = typeof args.file === "string" ? args.file : args.file.dataBase64;
      const mimeType = (typeof args.file === "string" ? undefined : args.file.mimeType) ?? "audio/mpeg";
      const key = `chat-voice/${m.characterId}/gen-${m.id}.mp3`;
      await ctx.blobs.put(key, base64ToBytes(dataBase64), { contentType: mimeType });
      const url = await ctx.blobs.getUrl(key);
      await db.update(schema.messages).set({
        mediaUrl: url, mediaBlobKey: key, mediaStatus: "ready",
        isRead: 0, mediaCallbackToken: null,
      }).where(eq(schema.messages.id, m.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  retryVoice: defineAction({
    description: "重新合成一条发送失败的好友语音（仍用TA的固定音色）。",
    request: z.object({ messageId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [m] = await db.select().from(schema.messages)
        .where(eq(schema.messages.id, args.messageId));
      if (!m || m.mediaType !== "voice" || m.role !== "character"
        || m.mediaStatus !== "failed") {
        throw new Error("这条语音不需要重发");
      }
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, m.characterId));
      if (!c) throw new Error("好友不存在");
      const voice = await ensureVoiceProfile(ctx, c);
      await db.update(schema.messages).set({ mediaStatus: "pending" })
        .where(eq(schema.messages.id, m.id));
      ctx.invalidateQueries();
      await startCharacterVoice(ctx, c, m.id, m.text || m.mediaDesc, voice);
      return { ok: true };
    },
  }),

  ensureLanguageProfiles: defineAction({
    description: "为还没有语言设定的好友补赋中文水平档位（非华语地区按背景与职业分流利/磕巴/主要说母语，华语地区流利、国内母语），并给已有国外卡片补语言设定与简介译文（可重复执行，已有设定的不动）。",
    request: z.object({}),
    response: z.object({
      filled: z.number(), cardsFilled: z.number(), remaining: z.number(),
    }),
    async handler(ctx) {
      // Owner-only effect, silent no-op for collaborators (the
      // client fires this on open for every viewer).
      if (ctx.viewer?.isOwner !== true) {
        return { filled: 0, cardsFilled: 0, remaining: 0 };
      }
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters)
        .orderBy(asc(schema.characters.id));
      const missing = chars.filter((c) => {
        const profile = parseProfile(c);
        const raw = profile.language as
          | { chinese_level?: string } | undefined;
        return !raw?.chinese_level;
      });
      let filled = 0;
      if (missing.length > 0) {
        // Judge each existing friend from their established profile:
        // background/speaking style may already imply a level (e.g.
        // studied in China, or only ever sprinkled native words).
        // The deterministic derivation is the fallback and the
        // starting point, so a model hiccup never blocks the tier.
        const judged = new Map<number, {
          level: ChineseLevel; background: string;
          introTranslation: string | null;
          signatureTranslation: string | null;
        }>();
        const foreign = missing.filter(
          (c) => !CHINESE_REGION_COUNTRIES.has(c.country.trim()));
        if (foreign.length > 0) {
          try {
            const out = await ctx.inference.complete(
              `下面是几位已经存在的好友（住在非华语地区）。为每人判定中文水平档位并写语言背景。档位：fluent=中文流利（留学/在中国工作/华人家庭/长期和中国人打交道等背景支撑）、halting=中文磕巴（学过一两年、能简单对话）、native_first=主要说母语（只会几句问候、靠翻译）。判定必须与各自已有背景、职业、简介、说话风格自洽；背景里没提中文经历的，按职业和阅历合理分配，三档都要有人、不要全填同一档。background 一两句写清母语、中文怎么学到这个水平。intro_translation_zh / signature_translation_zh：现有简介/签名主要是母语时给简体中文翻译，是中文时填 null。不要改动其他设定。\n\n${foreign.map((c) => {
                const profile = parseProfile(c);
                return `【id=${c.id}】${c.name}，${c.age}岁${c.gender}性，住在${c.country}${c.city}，职业${c.occupation}。简介：${c.intro}签名：${c.signature}背景：${String(profile.background ?? "")}说话风格：${String(profile.speaking_style ?? "")}口头禅：${String(profile.catchphrase ?? "")}`;
              }).join("\n\n")}`,
              {
                schema: z.object({
                  people: z.array(z.object({
                    id: z.number(),
                    chinese_level: z.enum(["fluent", "halting", "native_first"]),
                    background: z.string(),
                    intro_translation_zh: z.string().nullable(),
                    signature_translation_zh: z.string().nullable(),
                  })),
                }),
                system: PERSONA_RULES,
                timeout_secs: 180,
              },
            );
            for (const person of out.people) {
              judged.set(person.id, {
                level: person.chinese_level,
                background: person.background.trim(),
                introTranslation: person.intro_translation_zh?.trim() || null,
                signatureTranslation:
                  person.signature_translation_zh?.trim() || null,
              });
            }
          } catch { /* deterministic derivation below */ }
        }
        for (const c of missing) {
          const profile = parseProfile(c);
          const derived = languageOf(c);
          const j = judged.get(c.id);
          const lang: LanguageProfile = j
            ? {
              ...derived, chinese_level: j.level,
              background: j.background || derived.background,
            }
            : derived;
          profile.language = lang;
          if (j?.introTranslation && !profile.intro_translation_zh) {
            profile.intro_translation_zh = j.introTranslation;
          }
          if (j?.signatureTranslation && !profile.signature_translation_zh) {
            profile.signature_translation_zh = j.signatureTranslation;
          }
          // Their typing pace follows the tier from now on.
          const style = storedChatStyle(c);
          if (style && lang.chinese_level !== "native"
            && lang.chinese_level !== "fluent") {
            profile.chat_style = adjustChatStyleForLanguage(style, lang);
          }
          const profileJson = JSON.stringify(profile);
          await db.update(schema.characters).set({ profileJson })
            .where(eq(schema.characters.id, c.id));
          c.profileJson = profileJson;
          filled++;
        }
      }
      // Existing pool/preparing cards from non-Chinese regions get
      // a tier too, and their intro is rewritten to match it (with
      // translation), so the deck already shows the real level.
      let cardsFilled = 0;
      const cards = (await db.select().from(schema.cards)
        .where(inArray(schema.cards.status, ["pool", "preparing"])))
        .filter((card) => {
          if (CHINESE_REGION_COUNTRIES.has(card.country.trim())) return false;
          try {
            const sk = JSON.parse(card.skeletonJson) as { seed?: Seed };
            return !sk.seed?.language;
          } catch { return true; }
        });
      if (cards.length > 0) {
        const assigned = cards.map((card) => ({
          card,
          lang: makeLanguageProfile(card.country, card.occupation, card.age),
        }));
        const rewritten = new Map<number, {
          intro: string; introTranslation: string | null;
          tags: string[];
        }>();
        try {
          const out = await ctx.inference.complete(
            `下面是几张已有的好友卡片（住在非华语地区），每人已定好中文水平档位。按档位重写公开简介 intro（1-2句，保留原简介的生活信息和性格，只是换成符合档位的语言：流利=自然中文偶尔夹母语词，磕巴=简单短句中文偶尔语序小错/夹母语词，主要母语=母语为主可夹一句简单中文）和 tags（3-4个，按档位语言）；intro_translation_zh 在简介主要是母语时给简体中文翻译，否则 null。\n\n${assigned.map(({ card, lang }) => `【id=${card.id}】${card.name}，${card.age}岁，住在${card.country}${card.city}，职业${card.occupation}，母语${lang.native_language}，中文水平「${CHINESE_LEVEL_LABEL[lang.chinese_level]}」（${lang.background}）。原简介：${card.intro}原标签：${parseTags(card.tagsJson).join("、")}`).join("\n\n")}`,
            {
              schema: z.object({
                people: z.array(z.object({
                  id: z.number(), intro: z.string(),
                  intro_translation_zh: z.string().nullable(),
                  tags: z.array(z.string()),
                })),
              }),
              system: PERSONA_RULES,
              timeout_secs: 180,
            },
          );
          for (const person of out.people) {
            if (person.intro.trim()) {
              rewritten.set(person.id, {
                intro: person.intro.trim(),
                introTranslation: person.intro_translation_zh?.trim() || null,
                tags: person.tags.slice(0, 4),
              });
            }
          }
        } catch { /* keep original intro, tier still recorded */ }
        for (const { card, lang } of assigned) {
          let skeleton: Record<string, unknown> = {};
          try {
            skeleton = JSON.parse(card.skeletonJson) as Record<string, unknown>;
          } catch { /* rebuild below */ }
          const seed = (skeleton.seed ?? {
            age: card.age, gender: card.gender, city: card.city,
            country: card.country, occupation: card.occupation,
            personality: "", rhythm: "", postStyle: "", worry: "",
            chatStyleMode: sampleChatStyleMode("", card.occupation, card.age),
          }) as Seed;
          seed.language = lang;
          skeleton.seed = seed;
          const rw = rewritten.get(card.id);
          if (rw) skeleton.intro_translation_zh = rw.introTranslation;
          await db.update(schema.cards).set({
            skeletonJson: JSON.stringify(skeleton),
            ...(rw ? {
              intro: rw.intro,
              tagsJson: JSON.stringify(rw.tags),
            } : {}),
          }).where(eq(schema.cards.id, card.id));
          cardsFilled++;
        }
      }
      if (filled + cardsFilled > 0) ctx.invalidateQueries();
      return { filled, cardsFilled, remaining: missing.length - filled };
    },
  }),

  ensureVoices: defineAction({
    description: "为还没有固定音色的好友按形象与性格分配音色（避开已有好友的音色），并修复已有好友之间的音色重复：能换到未用音色的换掉，音色库不够时拉开语速并记录原因（可重复执行，无重复时不动）。",
    request: z.object({}),
    response: z.object({
      filled: z.number(), reassigned: z.number(), separated: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters)
        .orderBy(asc(schema.characters.id));
      let filled = 0;
      for (const c of chars) {
        if (!storedVoice(c)) {
          await ensureVoiceProfile(ctx, c);
          filled++;
        }
      }
      const { reassigned, separated } = await repairVoiceDuplicates(ctx);
      if (filled + reassigned + separated > 0) ctx.invalidateQueries();
      return { filled, reassigned, separated };
    },
  }),

  ensureImportantMemories: defineAction({
    description: "为还没有重要记忆的好友从已有记忆摘要与聊天记录里回填一批重要记忆（默认每次2位，limit 可放大到一次跑完，逐条带日期；总量上限100条，超限的旧数据会收敛并留删除日志；可重复执行，全部回填完后不动）。",
    request: z.object({
      limit: z.number().int().min(1).max(100).optional(),
    }),
    response: z.object({ filled: z.number(), added: z.number(), remaining: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters)
        .orderBy(asc(schema.characters.id));
      // Converge any legacy over-cap storage first (cap is hard;
      // removals are logged in the profile).
      for (const c of chars) {
        const profile = parseProfile(c);
        if (enforceImportantMemoryCap(profile) > 0) {
          const profileJson = JSON.stringify(profile);
          await db.update(schema.characters).set({ profileJson })
            .where(eq(schema.characters.id, c.id));
          c.profileJson = profileJson;
          ctx.invalidateQueries();
        }
      }
      const pending = chars.filter((c) => {
        const profile = parseProfile(c);
        return profile.important_memories_backfilled !== true
          && importantMemoriesOf(profile).length === 0;
      });
      let filled = 0;
      let added = 0;
      for (const c of pending.slice(0, args.limit ?? 2)) {
        const rows = (await db.select().from(schema.messages)
          .where(eq(schema.messages.characterId, c.id))
          .orderBy(asc(schema.messages.id)))
          .filter((m) => m.rejected !== 1 && isDelivered(m, Date.now()));
        const profile = parseProfile(c);
        // Nothing to remember yet: mark done so we never spin on
        // a friend nobody has talked to; live chat will fill it.
        if (rows.length < 2 && !c.memorySummary.trim()) {
          profile.important_memories_backfilled = true;
          const profileJson = JSON.stringify(profile);
          await db.update(schema.characters).set({ profileJson })
            .where(eq(schema.characters.id, c.id));
          c.profileJson = profileJson;
          filled++;
          continue;
        }
        const transcript = rows.slice(-160).map((m) => {
          const d = new Date(effectiveTime(m));
          const when = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          return `[${when}] ${messageContextLine(m, c.name)}`;
        }).join("\n").slice(-14000);
        try {
          const out = await ctx.inference.complete(
            `你是${c.name}。下面是你和用户从加上好友到现在的聊天记录（带日期，方括号里是发过的照片/视频/语音内容）和你现有的记忆摘要。请从中挑出值得单独记一辈子的重要记忆，逐条列出（储存总量上限100条）。\n\n只记真正重要的：用户信息（对方的城市、职业、家人、宠物、生日、长期喜好与雷点）、约定承诺（答应过什么、约好什么）、重要事件（关系节点、见面计划、人生大事）、情绪节点（对方明显开心/难过/脆弱的时刻及原因）、照片视频（互相发过的重要照片视频及其内容）。每条一句话、具体带细节；at 填这件事发生的日期（YYYY-MM-DD，按聊天记录里的时间）；不要记日常寒暄和琐事；只记真实聊过的内容，绝不编造加好友之前的交情。最多 12 条，宁缺毋滥，没有就返回空数组。\n\n你的记忆摘要：${cleanMemorySummary(c.memorySummary) || "（暂无）"}\n\n聊天记录：\n${transcript}`,
            {
              schema: z.object({
                memories: z.array(z.object({
                  category: z.enum(IMPORTANT_MEMORY_CATEGORIES),
                  text: z.string(),
                  at: z.string(),
                })),
              }),
              system: ROLEPLAY_RULES,
              timeout_secs: 180,
            });
          const n = appendImportantMemories(profile, out.memories
            .map((m) => ({
              category: m.category,
              text: m.text,
              at: /^\d{4}-\d{2}-\d{2}/.test(m.at) ? `${m.at.slice(0, 10)}T12:00:00+08:00` : undefined,
            }))
            .slice(0, 12)).added;
          profile.important_memories_backfilled = true;
          const profileJson = JSON.stringify(profile);
          await db.update(schema.characters).set({ profileJson })
            .where(eq(schema.characters.id, c.id));
          c.profileJson = profileJson;
          filled++;
          added += n;
        } catch {
          // Leave unmarked; the next open retries this friend.
        }
      }
      if (filled > 0) ctx.invalidateQueries();
      return { filled, added, remaining: Math.max(0, pending.length - filled) };
    },
  }),

  ensureCharacterSheets: defineAction({
    description: "为还没有四宫格设定图的好友在后台补生成（每次最多2位，失败下次重试，不阻塞聊天）。",
    request: z.object({}),
    response: z.object({ generated: z.number(), missing: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const hidden = await hiddenCharacterIds(ctx);
      const chars = (await db.select().from(schema.characters)
        .orderBy(asc(schema.characters.id)))
        .filter((c) => !c.sheetBlobKey && !hidden.has(c.id));
      let generated = 0;
      for (const c of chars.slice(0, 2)) {
        if (await generateCharacterSheet(ctx, c)) generated++;
      }
      if (generated > 0) ctx.invalidateQueries();
      return { generated, missing: chars.length - generated };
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
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, m.characterId));
      if (c?.blocked === 1) throw new Error("对方已开启好友验证，你还不是他（她）的好友");
      const liked = m.userLiked !== 1;
      const likeCount = Math.max(0, m.likeCount + (liked ? 1 : -1));
      await db.update(schema.moments).set({ userLiked: liked ? 1 : 0, likeCount })
        .where(eq(schema.moments.id, m.id));
      if (c) {
        await ensureAffection(ctx, [c]);
        // A like is a tiny warmth; unliking takes it back. Toggling
        // cannot farm affection: the two cancel out.
        await applyAffectionChange(ctx, c, {
          delta: liked ? 0.1 : -0.1,
          reason: liked ? "给TA的朋友圈点了赞" : "取消了朋友圈点赞",
        });
      }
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
      if (c?.blocked === 1) throw new Error("对方已开启好友验证，你还不是他（她）的好友");
      // Post first, decide the (possible) later reply afterwards —
      // never make the user wait on the friend.
      const [row] = await db.insert(schema.comments).values({
        momentId: m.id, author: "user", text: args.text,
      }).returning();
      if (!row) throw new Error("评论发送失败");
      ctx.invalidateQueries();
      if (c) {
        await ensureAffection(ctx, [c]);
        // Commenting warms things a little; a hostile comment cools
        // them. Kept small — chat is where affection really moves.
        const hostile = /滚|傻|蠢|垃圾|恶心|闭嘴|有病|去死|讨厌你|真丑/.test(args.text);
        const warm = /好看|喜欢|羡慕|厉害|可爱|想你|爱你|抱抱|加油|辛苦了|好吃|漂亮|帅/.test(args.text);
        await applyAffectionChange(ctx, c, {
          delta: hostile ? -1.2 : warm ? 0.4 : 0.2,
          reason: hostile
            ? `在朋友圈留了不友善的评论「${args.text.slice(0, 30)}」`
            : `在朋友圈评论了「${args.text.slice(0, 30)}」`,
        });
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
    description: "打开应用时调用：按离线时长仿真好友主动发来的消息（本地抽签、只生成到期好友的），并补生成离线期间的新动态。",
    request: z.object({}),
    response: z.object({
      newMoments: z.number(), proactiveFrom: z.string().nullable(),
      proactiveNames: z.array(z.string()), proactiveCount: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      const now = Date.now();
      const none = {
        newMoments: 0, proactiveFrom: null,
        proactiveNames: [] as string[], proactiveCount: 0,
      };
      if (!s.lastVisitAt) {
        await db.update(schema.settings).set({ lastVisitAt: new Date(now) }).where(eq(schema.settings.id, 1));
        return none;
      }
      const elapsedH = (now - s.lastVisitAt.getTime()) / 3600_000;
      if (elapsedH < 1) return none;
      const hidden = await hiddenCharacterIds(ctx);
      const chars = (await db.select().from(schema.characters))
        .filter((c) => c.blocked !== 1 && !hidden.has(c.id));
      if (chars.length === 0) {
        await db.update(schema.settings).set({ lastVisitAt: new Date(now) }).where(eq(schema.settings.id, 1));
        return none;
      }
      await ensureAffection(ctx, chars);
      // Proactive messages first: a purely local draw over each
      // friend's sampled due time — only friends who came due
      // during the away window cost a (batched) model call.
      const freq = proactiveFreqOf(s);
      const candidates = await planProactive(
        ctx, chars, freq, "catchup", s.lastVisitAt.getTime(), now);
      const sent = await generateProactive(ctx, candidates, freq);
      const proactive = {
        proactiveFrom: sent[0]?.name ?? null,
        proactiveNames: sent.map((x) => x.name),
        proactiveCount: sent.reduce((sum, x) => sum + x.count, 0),
      };
      // Moments keep their slower cadence; a short absence only
      // rolls the proactive draw and leaves lastVisitAt alone so
      // the moments window keeps accumulating.
      if (elapsedH < 4) return { newMoments: 0, ...proactive };
      const windowH = Math.min(elapsedH, 72);
      const count = Math.max(1, Math.min(8, Math.round(windowH / 8)));
      const recent = await db.select().from(schema.moments)
        .orderBy(desc(schema.moments.createdAt)).limit(30);
      // Two-stage, batched: catalogs first, each friend decides
      // whether their offline moment needs library details
      // (recent state, habits, a real experience), then moments
      // are written from core + fetched entries only.
      const sharedRows = await db.select().from(schema.sharedMemories)
        .where(inArray(schema.sharedMemories.characterId,
          chars.map((c) => c.id)))
        .orderBy(desc(schema.sharedMemories.createdAt),
          desc(schema.sharedMemories.id));
      const prepared = chars.map((c) => ({
        c,
        core: coreContext(c, { summary: false, postStyle: true }),
        entries: buildLibrary(
          c,
          sharedRows.filter((m) => m.characterId === c.id),
          recent.filter((m) => m.characterId === c.id).slice(0, 5)),
      }));
      const lookups = await decideLibraryLookupBatch(ctx, prepared.map((x) => ({
        c: x.c, core: x.core, entries: x.entries,
        scene: `用户离开了约 ${Math.round(elapsedH)} 小时，TA在这段时间里照常生活，可能随手发了朋友圈动态（也可能一条没发）。`,
      })));
      const out = await ctx.inference.complete(
        `现在是北京时间 ${new Date(now).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}。用户离开了约 ${Math.round(elapsedH)} 小时。好友们在这段时间里照常生活，请为他们生成 ${count} 条新朋友圈动态（分布在不同好友身上，严格按各自的发动态风格分配：高频型可以多发，潜水型和低频型这段时间可能一条都没发、不要硬凑；同一人不要超过其风格的正常频率。hours_ago 在 0.3 到 ${Math.round(windowH)} 之间，内容与那个时间点匹配，深夜不发正午内容；不要重复他们最近发过的内容；没翻看的近期状态与计划不要编造具体安排）。

好友基本信息（附各自翻看过的资料）：
${prepared.map((x) => {
          const fetched = fetchedLibraryText(x.entries, lookups.get(x.c.id) ?? []);
          return `【id=${x.c.id}】\n${x.core}${fetched ? `\n\n${fetched}` : ""}`;
        }).join("\n\n")}

他们最近的动态（避免重复）：${recent.map((m) => m.text).join(" / ") || "无"}

每条动态输出 character_id、text（按各自语言设定写）、translation_zh（主要是母语时给中文翻译，否则 null）、hours_ago、location、photo_scene（配图场景或 null，用中文写；${MOMENT_PHOTO_SCENE_RULE}）、like_count。`,
        {
          schema: z.object({
            moments: z.array(momentGen.extend({ character_id: z.number() })),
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
          translationZh: m.translation_zh,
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
      await db.update(schema.settings).set({ lastVisitAt: new Date(now) }).where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { newMoments: inserted, ...proactive };
    },
  }),

  checkLiveMoments: defineAction({
    description: "应用开着时定期调用：到期的好友按各自节奏发布新动态、或偶尔主动发来消息（都先以未读提示出现，不打断浏览与聊天），并记录最后在线时间。",
    request: z.object({}),
    response: z.object({
      newMoments: z.number(),
      fromNames: z.array(z.string()),
      pendingNew: z.number(),
      nextDueAt: z.string().nullable(),
      proactiveFrom: z.string().nullable(),
      proactiveId: z.number().nullable(),
      proactiveCount: z.number(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const s = await getSettings(ctx);
      if (s.bootstrapped !== 1) {
        return {
          newMoments: 0, fromNames: [], pendingNew: 0, nextDueAt: null,
          proactiveFrom: null, proactiveId: null, proactiveCount: 0,
        };
      }
      // The client only starts polling after the on-open catchUp has
      // run, so touching lastVisitAt here is safe: it now means "the
      // app was last open at…", and the next catchUp measures the
      // genuinely-offline gap instead of re-covering open time that
      // live moments already filled.
      await db.update(schema.settings).set({ lastVisitAt: new Date() })
        .where(eq(schema.settings.id, 1));
      const moments = await resolveLiveMoment(ctx);
      const proactive = await resolveLiveProactive(ctx).catch(() => null);
      return {
        ...moments,
        proactiveFrom: proactive?.name ?? null,
        proactiveId: proactive?.id ?? null,
        proactiveCount: proactive?.count ?? 0,
      };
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

  checkPendingReplies: defineAction({
    description: "补齐到期的延迟聊天回复（对方睡醒/忙完后），并修复任何被竞态丢掉的回复；打开应用时与停留期间定期调用。",
    request: z.object({}),
    response: z.object({ replied: z.number(), names: z.array(z.string()) }),
    async handler(ctx) {
      return resolvePendingReplies(ctx);
    },
  }),

  requestReadd: defineAction({
    description: "向已拉黑你的好友重新发送好友申请，可附带留言（留言一定送达）；是否通过由对方按人设、过往不愉快与留言内容决定，延迟后揭晓。",
    request: z.object({
      characterId: z.number().int().positive(),
      message: z.string().trim().max(200).optional(),
    }),
    response: z.object({
      applicationId: z.number(),
      status: z.enum(["pending"]),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      if (c.blocked !== 1) throw new Error("对方没有拉黑你，可以直接聊天");
      const message = args.message?.trim() ?? "";
      // No spam-retrying: one pending request at a time, and a
      // cooldown after a refusal.
      const previous = await db.select().from(schema.applications)
        .where(and(
          eq(schema.applications.kind, "readd"),
          eq(schema.applications.characterId, c.id),
        ))
        .orderBy(desc(schema.applications.id));
      if (previous.some((a) => a.status === "pending")) {
        throw new Error("申请已经发出去了，等对方考虑一下吧");
      }
      const lastRejected = previous.find((a) => a.status === "rejected");
      if (lastRejected?.resolvedAt
        && Date.now() - lastRejected.resolvedAt.getTime() < 15 * 60_000) {
        throw new Error("对方刚拒绝不久，过一会儿再试吧，留言太频繁反而不好");
      }
      // The message always reaches them; they decide by personality,
      // how bad things got, and what the message says. The model
      // judges an acceptance probability, the server rolls it, and
      // the answer is revealed after a natural delay.
      let acceptProbability = 0.35;
      let warmth = 0.4;
      try {
        // Two-stage: the decision may need the record of how
        // feelings soured — the model picks its entries first,
        // with the affection-history record as explicit fallback.
        const core = coreContext(c);
        const entries = await loadLibrary(ctx, c);
        const picked = await decideLibraryLookup(ctx, {
          c, core, entries,
          scene: `你之前把用户拉黑了（好感度降到了零）。现在用户重新向你发送好友申请${message ? `，附带留言：「${message}」` : "，没有附带留言"}，你要决定有多大可能通过。`,
          fallbackIds: [
            "profile:affection_history",
            ...explicitLookupFallback(message, entries),
          ],
        });
        const fetched = fetchedLibraryText(entries, picked);
        const out = await ctx.inference.complete(
          `你的基本信息：\n${core}${fetched ? `\n\n${fetched}` : ""}\n\n你之前把用户拉黑了（好感度降到了零）。\n\n现在用户重新向你发送好友申请${message ? `，附带留言：「${message}」` : "，没有附带留言"}。留言已经送到你手里。按你的性格、之前不愉快的程度、留言的真诚度决定你有多大可能通过：accept_probability 0-1（真诚道歉、说清缘由会提高；敷衍、纠缠、辱骂、威胁会降到接近0；没留言通常偏低），warmth 0-1 表示你对这条留言的好感（决定通过后好感度从多低重新开始）。`,
          {
            schema: z.object({
              accept_probability: z.number(), warmth: z.number(),
            }),
            system: ROLEPLAY_RULES,
            timeout_secs: 120,
          },
        );
        acceptProbability = Math.max(0.03, Math.min(0.92, out.accept_probability));
        warmth = Math.max(0, Math.min(1, out.warmth));
      } catch { /* fall back to the default odds */ }
      const accepted = Math.random() < acceptProbability;
      const delayMs = Math.exp(Math.log(25_000)
        + Math.random() * (Math.log(240_000) - Math.log(25_000)));
      const [app] = await db.insert(schema.applications).values({
        cardId: 0, kind: "readd", message,
        name: c.name, city: c.city, photoUrl: c.avatarUrl,
        status: "pending", decision: accepted ? "accept" : "reject",
        characterId: c.id,
        // Accepted: affection restarts low, warmer message = a
        // slightly less cold restart. Memory is kept either way.
        affectionReset: Math.round((2 + warmth * 5) * 10) / 10,
        resolveAt: new Date(Date.now() + delayMs),
      }).returning();
      if (!app) throw new Error("申请发送失败");
      ctx.invalidateQueries();
      return { applicationId: app.id, status: "pending" as const };
    },
  }),

  adjustAffection: defineAction({
    description: "手动调整一位好友的好感度与关系类型（陌生人/初识/朋友/死党/情侣/前任/主仆，仅当设置里开启「手动调整好感度/关系」时可用，空间主人专属）；设为主仆后角色对用户要求言出必从；调到0会拉黑，从0调高会解除拉黑。",
    request: z.object({
      characterId: z.number().int().positive(),
      affection: z.number().min(0).max(300),
      relationship: relationshipShape,
    }),
    response: z.object({
      affection: z.number(),
      relationship: relationshipShape,
      blocked: z.boolean(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const s = await getSettings(ctx);
      if (s.manualAffection !== 1) {
        throw new Error("先在设置里开启「手动调整好感度/关系」");
      }
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      await ensureAffection(ctx, [c]);
      const result = await applyAffectionChange(ctx, c, {
        setValue: args.affection,
        relationshipOverride: args.relationship,
        reason: `手动调整：好感度设为 ${args.affection}，关系设为${RELATIONSHIP_LABEL[args.relationship]}${args.affection <= 0 ? "（触发拉黑）" : c.blocked === 1 ? "（解除拉黑）" : ""}`,
      });
      return {
        affection: result.value,
        relationship: result.relationship,
        blocked: result.blocked,
      };
    },
  }),

  updateSettings: defineAction({
    description: "更新设置：国外好友开关、好友主动联系频率（0关/1克制/2正常/3热情）、手动调整好感度/关系开关、展示角色档案开关、新好友仅推荐性别（不限/男性/女性）、新好友批次数量（1-30，默认10）、我的昵称。",
    request: z.object({
      foreignFriends: z.boolean().optional(),
      proactive: z.number().int().min(0).max(3).optional(),
      manualAffection: z.boolean().optional(),
      showArchive: z.boolean().optional(),
      recommendGender: z.enum(["", "男", "女"]).optional(),
      friendBatchSize: z.number().int().min(1).max(30).optional(),
      nickname: z.string().trim().min(1).max(20).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await getSettings(ctx);
      const patch: Partial<typeof schema.settings.$inferInsert> = {};
      if (args.foreignFriends !== undefined) patch.foreignFriends = args.foreignFriends ? 1 : 0;
      if (args.proactive !== undefined) patch.proactive = args.proactive;
      if (args.manualAffection !== undefined) patch.manualAffection = args.manualAffection ? 1 : 0;
      if (args.showArchive !== undefined) patch.showArchive = args.showArchive ? 1 : 0;
      if (args.recommendGender !== undefined) patch.recommendGender = args.recommendGender;
      // Lowering the batch never discards generated cards: the
      // excess becomes reserve and slides into the deck later.
      if (args.friendBatchSize !== undefined) patch.friendBatchSize = args.friendBatchSize;
      if (args.nickname !== undefined) patch.nickname = args.nickname;
      await db.update(schema.settings).set(patch).where(eq(schema.settings.id, 1));
      // Bulk-archive non-matching cards in one update each (the
      // per-card loop made these toggles wait on N serial writes).
      const archiveWhere = (extra: ReturnType<typeof ne>) =>
        db.update(schema.cards)
          .set({ status: "archived", purgeAt: new Date(Date.now() + 7 * 24 * 3600_000) })
          .where(and(
            inArray(schema.cards.status, ["pool", "preparing"]), extra));
      if (args.foreignFriends === false) {
        await archiveWhere(ne(schema.cards.country, "中国"));
      }
      if (args.recommendGender) {
        await archiveWhere(ne(schema.cards.gender, args.recommendGender));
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
      await db.delete(schema.sharedMemories)
        .where(eq(schema.sharedMemories.characterId, c.id));
      await db.delete(schema.applications)
        .where(eq(schema.applications.characterId, c.id));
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
      const sharedRows = await db.select().from(schema.sharedMemories)
        .orderBy(desc(schema.sharedMemories.createdAt),
          desc(schema.sharedMemories.id));
      const data = {
        exportedAt: new Date().toISOString(),
        friends: chars.map((c) => ({
          id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city, country: c.country,
          occupation: c.occupation, intro: c.intro, signature: c.signature, tags: parseTags(c.tagsJson),
          language: (() => { const l = languageOf(c); return {
            nativeLanguage: l.native_language, nativeLanguageCode: l.native_language_code,
            chineseLevel: l.chinese_level, chineseLevelLabel: CHINESE_LEVEL_LABEL[l.chinese_level],
            background: l.background, manual: l.manual === true,
          }; })(),
          // Appearance anchor text + fixed voice profile, surfaced
          // top-level so the owner can inspect them in the export.
          appearance: c.appearance,
          voice: storedVoice(c),
          characterSheet: c.sheetUrl
            ? { url: c.sheetUrl, blobKey: c.sheetBlobKey }
            : null,
          profile: safeParse(c.profileJson), state: safeParse(c.stateJson),
          memorySummary: c.memorySummary,
          importantMemories: importantMemoriesOf(parseProfile(c)),
          sharedMemories: sharedRows
            .filter((m) => m.characterId === c.id)
            .map(sharedMemoryOut),
          affection: c.affection, relationship: c.relationship,
          blocked: c.blocked === 1,
          moments: momentRows.filter((m) => m.characterId === c.id)
            .map((m) => ({ text: m.text, translationZh: m.translationZh, location: m.location, createdAt: m.createdAt.toISOString() })),
          messages: msgRows.filter((m) => m.characterId === c.id)
            .sort((a, b) => effectiveTime(a) - effectiveTime(b) || a.id - b.id)
            .map((m) => ({
              role: m.role, text: m.text, translationZh: m.translationZh,
              createdAt: new Date(effectiveTime(m)).toISOString(),
              mediaType: m.mediaType, mediaDesc: m.mediaDesc, mediaUrl: m.mediaUrl,
            })),
        })),
      };
      return { json: JSON.stringify(data, null, 2) };
    },
  }),

  getCharacterArchive: defineAction({
    description: "读取一位好友的完整角色档案：基本信息、形象基准原文、四宫格设定图、头像与全部照片、完整设定文档、好感度与变更记录、音色档案与可更换音色列表、重要记忆、共享记忆（应用外真实经历，独立板块）、记忆摘要、全部朋友圈与完整聊天记录（仅空间主人、且设置里开启「展示角色档案」时可用）。",
    request: z.object({ characterId: z.number().int().positive() }),
    response: z.object({
      basic: z.object({
        id: z.number(), name: z.string(), age: z.number(), gender: z.string(),
        city: z.string(), country: z.string(), occupation: z.string(),
        intro: z.string(), introTranslation: z.string().nullable(),
        signature: z.string(), signatureTranslation: z.string().nullable(),
        tags: z.array(z.string()),
        avatarUrl: z.string().nullable(),
        avatarBlobKey: z.string().nullable(), createdAt: z.string(),
        relationship: relationshipShape, blocked: z.boolean(),
        blockedAt: z.string().nullable(), affection: z.number().nullable(),
      }),
      appearance: z.string(),
      language: z.object({
        nativeLanguage: z.string(), nativeLanguageCode: z.string(),
        chineseLevel: z.enum(["native", "fluent", "halting", "native_first"]),
        levelLabel: z.string(), background: z.string(),
        manual: z.boolean(), voiceLanguage: z.string(),
      }),
      sheetUrl: z.string().nullable(),
      sheetBlobKey: z.string().nullable(),
      photos: z.array(z.object({
        id: z.string(), url: z.string(),
        kind: z.enum(["avatar", "moment", "chat-character", "chat-user"]),
        caption: z.string(), createdAt: z.string().nullable(),
      })),
      doc: z.object({
        background: z.string(), personalityDetail: z.string(), habits: z.string(),
        likes: z.string(), dislikes: z.string(), speakingStyle: z.string(),
        catchphrase: z.string(), relationshipToUser: z.string(),
        currentState: z.string(), recentPlan: z.string(),
        seed: z.object({
          personality: z.string(), rhythm: z.string(),
          postStyle: z.string(), worry: z.string(),
        }).nullable(),
        chatStyle: z.object({
          mode: z.enum(["burst", "balanced", "longform", "terse"]),
          label: z.string(), description: z.string(),
          burstiness: z.number(), avgChars: z.number(), typingCps: z.number(),
          pauseMs: z.number(), thinkMs: z.number(),
        }).nullable(),
      }),
      affectionHistory: z.array(z.object({
        at: z.string(), delta: z.number(), value: z.number(), reason: z.string(),
      })),
      voice: z.object({
        voiceId: z.string(), voiceName: z.string(), description: z.string(),
        speed: z.number(), manual: z.boolean(),
        sharedNote: z.string().nullable(), voiceDescription: z.string(),
      }).nullable(),
      // Every catalog voice for this friend's gender, so the owner
      // can preview and hand-pick a different fixed voice (e.g.
      // Mellow Saxophone) right in the archive.
      voiceOptions: z.array(z.object({
        voiceId: z.string(), voiceName: z.string(), description: z.string(),
        holders: z.array(z.string()),
      })),
      importantMemories: z.array(z.object({
        id: z.string(), at: z.string(),
        category: z.enum(IMPORTANT_MEMORY_CATEGORIES), text: z.string(),
      })),
      // Shared memories, newest first — their own archive section,
      // separate from 重要记忆 above.
      sharedMemories: z.array(sharedMemoryShape),
      memorySummary: z.string(),
      moments: z.array(z.object({
        id: z.number(), text: z.string(), translationZh: z.string().nullable(),
        location: z.string(),
        photoUrl: z.string().nullable(), likeCount: z.number(),
        videoUrl: z.string().nullable(), videoPosterUrl: z.string().nullable(),
        userLiked: z.boolean(), createdAt: z.string(),
        comments: z.array(z.object({
          author: z.enum(["user", "character"]), text: z.string(),
          translationZh: z.string().nullable(), createdAt: z.string(),
        })),
      })),
      messages: z.array(z.object({
        id: z.number(), role: z.enum(["user", "character"]), text: z.string(),
        translationZh: z.string().nullable(),
        mediaType: z.enum(["image", "video", "voice"]).nullable(),
        mediaUrl: z.string().nullable(), mediaPosterUrl: z.string().nullable(),
        mediaDesc: z.string(), mediaDurationSec: z.number().nullable(),
        mediaStatus: z.enum(["ready", "pending", "failed"]),
        rejected: z.boolean(), createdAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      // The dossier is the owner's backstage view: collaborators get
      // nothing even if the toggle is on, and with the toggle off
      // the data does not leave the server at all.
      requireOwner(ctx);
      const s = await getSettings(ctx);
      if (s.showArchive !== 1) {
        throw new Error("先在设置里开启「展示角色档案」");
      }
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      await ensureAffection(ctx, [c]);
      const profile = parseProfile(c);
      let state: Record<string, unknown> = {};
      try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* keep empty */ }
      const seed = (profile.seed ?? null) as Record<string, unknown> | null;
      const str = (v: unknown) => (typeof v === "string" ? v : "");
      const chatStyle = storedChatStyle(c);
      const voice = storedVoice(c);
      const momentRows = await db.select().from(schema.moments)
        .where(eq(schema.moments.characterId, c.id))
        .orderBy(desc(schema.moments.createdAt));
      const momentIds = momentRows.map((m) => m.id);
      const commentRows = momentIds.length
        ? await db.select().from(schema.comments)
          .where(inArray(schema.comments.momentId, momentIds))
          .orderBy(asc(schema.comments.id))
        : [];
      const nowMs = Date.now();
      const messageRows = (await db.select().from(schema.messages)
        .where(eq(schema.messages.characterId, c.id)))
        // Bubbles still being typed are not history yet; they may
        // still be discarded if the user speaks again.
        .filter((m) => isDelivered(m, nowMs))
        .sort((a, b) => effectiveTime(a) - effectiveTime(b) || a.id - b.id);
      // Every photo of / from / to this friend, deduped by URL:
      // life photo first, then newest first.
      const photos: Array<{
        id: string; url: string;
        kind: "avatar" | "moment" | "chat-character" | "chat-user";
        caption: string; createdAt: string | null;
      }> = [];
      const seenUrls = new Set<string>();
      const addPhoto = (p: (typeof photos)[number]) => {
        if (seenUrls.has(p.url)) return;
        seenUrls.add(p.url);
        photos.push(p);
      };
      if (c.avatarUrl) {
        addPhoto({
          id: `avatar-${c.id}`, url: c.avatarUrl, kind: "avatar",
          caption: `${c.name}的生活照`, createdAt: null,
        });
      }
      const dated: typeof photos = [];
      for (const m of momentRows) {
        if (m.photoUrl) {
          dated.push({
            id: `moment-${m.id}`, url: m.photoUrl, kind: "moment",
            caption: m.location || m.text.slice(0, 40),
            createdAt: m.createdAt.toISOString(),
          });
        }
      }
      for (const m of messageRows) {
        if (m.mediaType === "image" && m.mediaStatus === "ready" && m.mediaUrl) {
          dated.push({
            id: `message-${m.id}`, url: m.mediaUrl,
            kind: m.role === "user" ? "chat-user" : "chat-character",
            caption: m.text || m.mediaDesc
              || (m.role === "user" ? "我发的照片" : `${c.name}发的照片`),
            createdAt: new Date(effectiveTime(m)).toISOString(),
          });
        }
      }
      dated.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
      for (const p of dated) addPhoto(p);
      return {
        basic: {
          id: c.id, name: c.name, age: c.age, gender: c.gender, city: c.city,
          country: c.country, occupation: c.occupation, intro: c.intro,
          introTranslation: str(profile.intro_translation_zh) || null,
          signature: c.signature,
          signatureTranslation: str(profile.signature_translation_zh) || null,
          tags: parseTags(c.tagsJson),
          avatarUrl: c.avatarUrl, avatarBlobKey: c.avatarBlobKey,
          createdAt: c.createdAt.toISOString(),
          relationship: c.relationship, blocked: c.blocked === 1,
          blockedAt: c.blockedAt?.toISOString() ?? null,
          affection: c.affection,
        },
        appearance: c.appearance,
        language: (() => { const l = languageOf(c); return {
          nativeLanguage: l.native_language,
          nativeLanguageCode: l.native_language_code,
          chineseLevel: l.chinese_level,
          levelLabel: CHINESE_LEVEL_LABEL[l.chinese_level],
          background: l.background, manual: l.manual === true,
          voiceLanguage: l.chinese_level === "native_first" ? l.native_language : "中文",
        }; })(),
        sheetUrl: c.sheetUrl,
        sheetBlobKey: c.sheetBlobKey,
        photos,
        doc: {
          background: str(profile.background),
          personalityDetail: str(profile.personality_detail),
          habits: str(profile.habits),
          likes: str(profile.likes),
          dislikes: str(profile.dislikes),
          speakingStyle: str(profile.speaking_style),
          catchphrase: str(profile.catchphrase),
          relationshipToUser: str(profile.relationship_to_user),
          currentState: str(state.current_state),
          recentPlan: str(state.recent_plan),
          seed: seed ? {
            personality: str(seed.personality), rhythm: str(seed.rhythm),
            postStyle: str(seed.postStyle), worry: str(seed.worry),
          } : null,
          chatStyle: chatStyle ? {
            mode: chatStyle.mode,
            label: CHAT_STYLE_LABEL[chatStyle.mode],
            description: chatStyle.description,
            burstiness: chatStyle.burstiness, avgChars: chatStyle.avg_chars,
            typingCps: chatStyle.typing_cps, pauseMs: chatStyle.pause_ms,
            thinkMs: chatStyle.think_ms,
          } : null,
        },
        affectionHistory: affectionHistory(c),
        voice: voice ? {
          voiceId: voice.voice_id,
          voiceName: voice.voice_name, description: voice.description,
          speed: voice.speed, manual: voice.manual === true,
          sharedNote: voice.shared_note ?? null,
          voiceDescription: str(profile.voice_description),
        } : (str(profile.voice_description) ? {
          voiceId: "", voiceName: "", description: "", speed: 100,
          manual: false, sharedNote: null,
          voiceDescription: str(profile.voice_description),
        } : null),
        voiceOptions: await (async () => {
          const all = await db.select().from(schema.characters);
          return VOICE_CATALOG
            .filter((v) => v.gender === c.gender)
            .map((v) => ({
              voiceId: v.id, voiceName: v.name, description: v.desc,
              holders: all
                .filter((x) => x.id !== c.id && storedVoice(x)?.voice_id === v.id)
                .map((x) => x.name),
            }));
        })(),
        importantMemories: importantMemoriesOf(profile),
        sharedMemories: (await db.select().from(schema.sharedMemories)
          .where(eq(schema.sharedMemories.characterId, c.id))
          .orderBy(desc(schema.sharedMemories.createdAt),
            desc(schema.sharedMemories.id)))
          .map(sharedMemoryOut),
        memorySummary: c.memorySummary,
        moments: momentRows.map((m) => ({
          id: m.id, text: m.text, translationZh: m.translationZh,
          location: m.location, photoUrl: m.photoUrl,
          videoUrl: m.videoUrl, videoPosterUrl: m.videoPosterUrl,
          likeCount: m.likeCount, userLiked: m.userLiked === 1,
          createdAt: m.createdAt.toISOString(),
          comments: commentRows.filter((x) => x.momentId === m.id).map((x) => ({
            author: x.author, text: x.text, translationZh: x.translationZh,
            createdAt: x.createdAt.toISOString(),
          })),
        })),
        messages: messageRows.map((m) => ({
          id: m.id, role: m.role, text: m.text, translationZh: m.translationZh,
          mediaType: m.mediaType,
          mediaUrl: m.mediaUrl, mediaPosterUrl: m.mediaPosterUrl,
          mediaDesc: m.mediaDesc, mediaDurationSec: m.mediaDurationSec,
          mediaStatus: m.mediaStatus, rejected: m.rejected === 1,
          createdAt: new Date(effectiveTime(m)).toISOString(),
        })),
      };
    },
  }),

  postMomentAsCharacter: defineAction({
    description: "代一位好友发一条朋友圈动态（仅空间主人可用，协作者调不了）：把TA在现实平台（小红书/抖音/X等）发布的照片或视频同步进应用，以TA的身份出现在朋友圈信息流和TA的主页，视频可直接播放。file 传媒体文件：用 {\"$file\": \"文件路径\"} 传入本地照片/视频，或传 {dataBase64, mimeType, filename}；支持 jpg/png/webp/gif 和 mp4/webm/mov，约 48MB 以内。posterFile 可选传视频封面图（不传则用视频首帧）。text 是动态文案（与 file 至少要有一样），location 可选填地点，occurredAt 可选填发布时间（ISO，如 2026-12-24T20:30:00+08:00，补同步旧帖时用，不填为现在）。同一位好友已有文案完全相同的主人代发动态时不会重复发，返回 duplicate=true 和已有动态 id，所以重复同步是安全的。",
    request: z.object({
      characterId: z.number().int().positive(),
      text: z.string().trim().max(2000).default(""),
      location: z.string().trim().max(60).optional(),
      file: ownerMediaFileArg.optional(),
      posterFile: ownerMediaFileArg.optional(),
      occurredAt: z.string().trim().max(40).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      momentId: z.number(),
      duplicate: z.boolean(),
      characterName: z.string(),
      mediaType: z.enum(["image", "video", "none"]),
      createdAt: z.string(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      const text = stripMediaPlaceholders(args.text).trim().slice(0, 2000);
      if (!text && !args.file) {
        throw new Error("文案和照片/视频至少要有一样");
      }
      let createdAt = new Date();
      if (args.occurredAt) {
        const parsed = new Date(args.occurredAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("occurredAt 不是有效的日期时间");
        }
        // A future stamp would pin the post atop the feed; clamp it.
        createdAt = parsed.getTime() > Date.now() ? new Date() : parsed;
      }
      // Re-syncing the same real-platform post must not duplicate it:
      // an identical owner-posted caption for this friend already
      // in the feed is returned as-is.
      if (text) {
        const [existing] = await db.select().from(schema.moments)
          .where(and(
            eq(schema.moments.characterId, c.id),
            eq(schema.moments.source, "owner"),
            eq(schema.moments.text, text),
          ))
          .orderBy(desc(schema.moments.id)).limit(1);
        if (existing) {
          return {
            ok: true, momentId: existing.id, duplicate: true,
            characterName: c.name,
            mediaType: existing.videoUrl ? "video" as const
              : existing.photoUrl ? "image" as const : "none" as const,
            createdAt: existing.createdAt.toISOString(),
          };
        }
      }
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      let photoBlobKey: string | null = null;
      let photoUrl: string | null = null;
      let videoBlobKey: string | null = null;
      let videoUrl: string | null = null;
      let videoPosterBlobKey: string | null = null;
      let videoPosterUrl: string | null = null;
      let mediaType: "image" | "video" | "none" = "none";
      if (args.file) {
        const { bytes, mimeType } = decodeOwnerMedia(args.file);
        const key = `moment-media/${c.id}/owner-${stamp}.${mediaExt(mimeType)}`;
        await ctx.blobs.put(key, bytes, { contentType: mimeType });
        const url = await ctx.blobs.getUrl(key);
        if (mimeType.startsWith("video/")) {
          mediaType = "video";
          videoBlobKey = key;
          videoUrl = url;
          if (args.posterFile) {
            const poster = decodeOwnerMedia(args.posterFile);
            if (!poster.mimeType.startsWith("image/")) {
              throw new Error("视频封面要传一张照片");
            }
            videoPosterBlobKey =
              `moment-media/${c.id}/owner-${stamp}-poster.${mediaExt(poster.mimeType)}`;
            await ctx.blobs.put(videoPosterBlobKey, poster.bytes,
              { contentType: poster.mimeType });
            videoPosterUrl = await ctx.blobs.getUrl(videoPosterBlobKey);
          }
        } else {
          mediaType = "image";
          photoBlobKey = key;
          photoUrl = url;
        }
      }
      const [row] = await db.insert(schema.moments).values({
        characterId: c.id, text,
        location: args.location?.trim() ?? "",
        photoBlobKey, photoUrl,
        videoBlobKey, videoUrl, videoPosterBlobKey, videoPosterUrl,
        likeCount: 0, userLiked: 0,
        source: "owner", isRead: 1,
        createdAt,
      }).returning();
      if (!row) throw new Error("动态没能发出去，再试一次");
      ctx.invalidateQueries();
      return {
        ok: true, momentId: row.id, duplicate: false,
        characterName: c.name, mediaType,
        createdAt: row.createdAt.toISOString(),
      };
    },
  }),

  addSharedMemory: defineAction({
    description: "给一位好友写入一条共享记忆：TA在应用外真实经历过的事（如在 X/小红书/抖音 发帖刷帖、与主人在 Muse 对话的记录），写进后TA在应用里聊天时会记得并能自然提起。source 填来源（X/小红书/抖音/Muse对话/手动等），occurredAt 可选填事情发生的日期时间（ISO，如 2026-12-24T21:00:00+08:00，补记旧经历时用，不填为现在）。同一件事不要重复写入，先用 listSharedMemories 查已有记录（仅空间主人可用，主人的 Muse 同步现实平台经历时调用）。",
    request: z.object({
      characterId: z.number().int().positive(),
      content: z.string().trim().min(1, "先写下这段经历").max(2000),
      source: z.string().trim().min(1).max(40).default("手动"),
      occurredAt: z.string().trim().max(40).optional(),
    }),
    response: z.object({ memory: sharedMemoryShape }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      let createdAt = new Date();
      if (args.occurredAt) {
        const parsed = new Date(args.occurredAt);
        if (Number.isNaN(parsed.getTime())) {
          throw new Error("occurredAt 不是有效的日期时间");
        }
        createdAt = parsed;
      }
      const [row] = await db.insert(schema.sharedMemories).values({
        characterId: c.id,
        content: args.content,
        source: args.source,
        createdAt,
      }).returning();
      if (!row) throw new Error("共享记忆没能写进去，再试一次");
      ctx.invalidateQueries();
      return { memory: sharedMemoryOut(row) };
    },
  }),

  listSharedMemories: defineAction({
    description: "读取一位好友的全部共享记忆（应用外真实经历，独立板块），按时间倒序；同步新经历前先查，避免重复写入（仅空间主人可用）。",
    request: z.object({
      characterId: z.number().int().positive(),
      limit: z.number().int().min(1).max(500).default(200),
    }),
    response: z.object({ memories: z.array(sharedMemoryShape) }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      const rows = await db.select().from(schema.sharedMemories)
        .where(eq(schema.sharedMemories.characterId, c.id))
        .orderBy(desc(schema.sharedMemories.createdAt),
          desc(schema.sharedMemories.id))
        .limit(args.limit);
      return { memories: rows.map(sharedMemoryOut) };
    },
  }),

  deleteSharedMemory: defineAction({
    description: "删除一条共享记忆（按 id），删除后TA在应用里聊天时就不再记得这段经历（仅空间主人可用）。",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sharedMemories)
        .where(eq(schema.sharedMemories.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setCharacterVoice: defineAction({
    description: "在角色档案里手动更换一位好友的固定音色（如换成 Mellow Saxophone）与语速，之后TA的语音都用新音色；手动选定的音色不会被自动分配改动（仅空间主人、且开启「展示角色档案」时可用）。",
    request: z.object({
      characterId: z.number().int().positive(),
      voiceId: z.string().min(1).max(120),
      speed: z.number().int().min(80).max(120).optional(),
    }),
    response: z.object({
      voiceId: z.string(), voiceName: z.string(), speed: z.number(),
      sharedNote: z.string().nullable(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const s = await getSettings(ctx);
      if (s.showArchive !== 1) throw new Error("先在设置里开启「展示角色档案」");
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      const entry = VOICE_CATALOG.find((v) => v.id === args.voiceId);
      if (!entry) throw new Error("这个音色不在音色库里");
      if (entry.gender !== c.gender) {
        throw new Error(`「${entry.name}」是${entry.gender}声音色，不能给${c.name}用`);
      }
      const all = await db.select().from(schema.characters);
      const coHolders = all.filter(
        (x) => x.id !== c.id && storedVoice(x)?.voice_id === entry.id);
      const prev = storedVoice(c);
      const speed = args.speed ?? prev?.speed ?? 100;
      const profile = parseProfile(c);
      const voice: VoiceProfile = {
        voice_id: entry.id, voice_name: entry.name,
        description: prev?.description || entry.desc,
        speed, manual: true, changed_at: new Date().toISOString(),
        ...(coHolders.length > 0 ? {
          shared_note: `这是主人在档案里手动选定的音色「${entry.name}」，与另外 ${coHolders.length} 位好友（${coHolders.map((x) => x.name).join("、")}）相同；语速保持手动设定（本人 ${speed}，同音色好友 ${coHolders.map((x) => storedVoice(x)?.speed ?? 100).join("/")}）。`,
        } : {}),
      };
      profile.voice = voice;
      const profileJson = JSON.stringify(profile);
      await db.update(schema.characters).set({ profileJson })
        .where(eq(schema.characters.id, c.id));
      c.profileJson = profileJson;
      ctx.invalidateQueries();
      return {
        voiceId: voice.voice_id, voiceName: voice.voice_name,
        speed: voice.speed, sharedNote: voice.shared_note ?? null,
      };
    },
  }),

  previewCharacterVoice: defineAction({
    description: "试听一位好友在某个音色与语速下的声音：合成一句带TA名字的样本语音并缓存，之后可直接播放（仅空间主人、且开启「展示角色档案」时可用）。",
    request: z.object({
      characterId: z.number().int().positive(),
      voiceId: z.string().min(1).max(120),
      speed: z.number().int().min(80).max(120),
    }),
    response: z.object({
      status: z.enum(["pending", "ready", "failed"]),
      url: z.string().nullable(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const s = await getSettings(ctx);
      if (s.showArchive !== 1) throw new Error("先在设置里开启「展示角色档案」");
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      const entry = VOICE_CATALOG.find((v) => v.id === args.voiceId);
      if (!entry || entry.gender !== c.gender) throw new Error("这个音色不能用");
      const cacheKey = `${c.id}|${entry.id}|${args.speed}`;
      const [existing] = await db.select().from(schema.voicePreviews)
        .where(eq(schema.voicePreviews.cacheKey, cacheKey));
      if (existing?.status === "ready" && existing.url) {
        return { status: "ready" as const, url: existing.url };
      }
      // A fresh pending row means synthesis is already running.
      if (existing?.status === "pending"
        && Date.now() - existing.updatedAt.getTime() < 3 * 60_000) {
        return { status: "pending" as const, url: null };
      }
      const token = Array.from(crypto.getRandomValues(new Uint8Array(24)))
        .map((b) => b.toString(16).padStart(2, "0")).join("");
      if (existing) {
        await db.update(schema.voicePreviews).set({
          status: "pending", token, updatedAt: new Date(),
        }).where(eq(schema.voicePreviews.id, existing.id));
      } else {
        await db.insert(schema.voicePreviews).values({
          cacheKey, characterId: c.id, voiceId: entry.id,
          speed: args.speed, status: "pending", token,
        });
      }
      const text = `你好呀，我是${c.name}。以后就用这个声音跟你说话啦，听起来怎么样？`;
      const task = await ctx.agent.spawnTask(
        `请为「慢慢来」的角色档案合成一条音色试听语音，并通过 saveVoicePreview 动作回填。\n\n这是${c.name}（${c.age}岁${c.gender}性，住在${c.city}）的音色试听，音色是「${entry.name}」（${entry.desc}）。必须使用这个音色，命令如下（文本通过 stdin 传入，不要改音色和语速）：\n/opt/hatch/bin/tts speak --voice '${entry.id}' --language zh --speed ${args.speed} --output <输出mp3路径> --text-stdin\n语音文本（原样朗读，不要增删）：「${text}」\n生成完成后，调用 saveVoicePreview，参数 cacheKey="${cacheKey}"、token="${token}"，file 传 {"$file": "<生成mp3文件的路径>"}。如果生成失败，调用 saveVoicePreview，参数 cacheKey="${cacheKey}"、token="${token}"、failed=true。`,
        { expectsAction: "saveVoicePreview", dedupeKey: `voice-preview-${cacheKey}-${token.slice(0, 8)}` },
      ).catch(() => ({ ok: false as const, error: "spawn failed" }));
      if (!task.ok) {
        await db.update(schema.voicePreviews).set({
          status: "failed", token: null, updatedAt: new Date(),
        }).where(eq(schema.voicePreviews.cacheKey, cacheKey));
        return { status: "failed" as const, url: null };
      }
      return { status: "pending" as const, url: null };
    },
  }),

  saveVoicePreview: defineAction({
    description: "回填后台合成的音色试听语音（系统回调，凭单次令牌校验）。",
    request: z.object({
      cacheKey: z.string().min(1).max(200),
      token: z.string().min(1).max(100),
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
      const [row] = await db.select().from(schema.voicePreviews)
        .where(eq(schema.voicePreviews.cacheKey, args.cacheKey));
      if (!row || !row.token || row.token !== args.token) {
        return { ok: false };
      }
      if (args.failed || !args.file) {
        await db.update(schema.voicePreviews).set({
          status: "failed", token: null, updatedAt: new Date(),
        }).where(eq(schema.voicePreviews.id, row.id));
        return { ok: true };
      }
      const dataBase64 = typeof args.file === "string" ? args.file : args.file.dataBase64;
      const mimeType = (typeof args.file === "string" ? undefined : args.file.mimeType) ?? "audio/mpeg";
      const key = `voice-preview/${row.characterId}-${row.id}.mp3`;
      await ctx.blobs.put(key, base64ToBytes(dataBase64), {
        contentType: mimeType,
      });
      const url = await ctx.blobs.getUrl(key);
      await db.update(schema.voicePreviews).set({
        status: "ready", blobKey: key, url, token: null,
        updatedAt: new Date(),
      }).where(eq(schema.voicePreviews.id, row.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getCharacterExportData: defineAction({
    description: "读取一位好友的打包导出数据：AI 友好的 character.json 内容、README 与全部媒体文件清单（相对路径+地址），供浏览器打包成 zip（仅空间主人、且开启「展示角色档案」时可用）。",
    request: z.object({ characterId: z.number().int().positive() }),
    response: z.object({
      fileName: z.string(),
      documents: z.array(z.object({ path: z.string(), text: z.string() })),
      files: z.array(z.object({
        path: z.string(), url: z.string(), kind: z.string(),
      })),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const s = await getSettings(ctx);
      if (s.showArchive !== 1) throw new Error("先在设置里开启「展示角色档案」");
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      await ensureAffection(ctx, [c]);
      const { doc, files } = await buildCharacterExport(ctx, c, "");
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      return {
        fileName: `${c.name}-角色档案-${stamp}.zip`,
        documents: [
          { path: "README.md", text: exportReadme(`${c.name}的角色档案`, [
            `角色：${c.name}（${c.age}岁，${c.country}${c.city}，${c.occupation}）`,
            `导出时间：${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`,
          ]) },
          { path: "character.json", text: JSON.stringify(doc, null, 2) },
        ],
        files,
      };
    },
  }),

  getAllExportData: defineAction({
    description: "读取全部好友的打包导出数据：每位好友一个文件夹（character.json+媒体相对路径引用）加总索引，供浏览器打包成 zip（仅空间主人可用）。",
    request: z.object({}),
    response: z.object({
      fileName: z.string(),
      documents: z.array(z.object({ path: z.string(), text: z.string() })),
      files: z.array(z.object({
        path: z.string(), url: z.string(), kind: z.string(),
      })),
    }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const chars = await db.select().from(schema.characters)
        .orderBy(asc(schema.characters.id));
      await ensureAffection(ctx, chars);
      const documents: Array<{ path: string; text: string }> = [];
      const files: ExportFile[] = [];
      const index: Array<Record<string, unknown>> = [];
      for (const c of chars) {
        const prefix = `${c.name}-${c.id}/`;
        const built = await buildCharacterExport(ctx, c, prefix);
        documents.push({
          path: `${prefix}character.json`,
          text: JSON.stringify(built.doc, null, 2),
        });
        files.push(...built.files);
        index.push({
          id: c.id, name: c.name, folder: prefix.slice(0, -1),
          relationship: c.relationship,
          relationship_label: RELATIONSHIP_LABEL[c.relationship],
          affection: c.affection,
          important_memories: importantMemoriesOf(parseProfile(c)).length,
          files: built.files.length,
        });
      }
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      documents.unshift(
        { path: "README.md", text: exportReadme("「慢慢来」全部角色档案", [
          `共 ${chars.length} 位好友，每位一个文件夹，结构相同。`,
          "`index.json` 是总索引（角色、关系、好感度、重要记忆条数、文件数）。",
          `导出时间：${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`,
        ]) },
        { path: "index.json", text: JSON.stringify({
          schema: "virtual-social-space/all-characters@1",
          exported_at: new Date().toISOString(),
          characters: index,
        }, null, 2) },
      );
      return {
        fileName: `慢慢来-全部角色档案-${stamp}.zip`,
        documents, files,
      };
    },
  }),

  startExportUpload: defineAction({
    description: "开始一次档案 zip 上传：浏览器打包后分片发送，服务端拼好后存入空间 blobs、把文件本体写入 Muse 工作区并生成导出ID（仅空间主人可用）。",
    privileged: [exportFileContracts.deleteExportFile],
    request: z.object({
      fileName: z.string().trim().min(1).max(200),
      totalBytes: z.number().int().positive().max(190_000_000),
      chunkCount: z.number().int().positive().max(500),
    }),
    response: z.object({ sessionId: z.string() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      // Sweep abandoned staging (>2h) and expired packages (>7d,
      // blob included) so exports never accumulate forever.
      const staleChunks = new Date(Date.now() - 2 * 60 * 60_000);
      // Retained chunks of finished, unexpired packages are how
      // the workspace file gets (re)materialized for Muse (blob
      // bytes cannot be read back server-side), so only sweep
      // chunks of unfinished sessions.
      const manifests = await db.select().from(schema.exportChunks)
        .where(eq(schema.exportChunks.idx, -1));
      const finishedIds = new Set(manifests
        .filter((m) => {
          const r = parseExportResult(m.dataBase64);
          return r && Date.parse(r.expiresAt) >= Date.now();
        })
        .map((m) => m.sessionId));
      const staleChunkRows = await db.select({
        id: schema.exportChunks.id, sessionId: schema.exportChunks.sessionId,
      }).from(schema.exportChunks).where(and(
        gt(schema.exportChunks.idx, -1),
        lt(schema.exportChunks.createdAt, staleChunks),
      ));
      for (const chunk of staleChunkRows) {
        if (!finishedIds.has(chunk.sessionId)) {
          await db.delete(schema.exportChunks)
            .where(eq(schema.exportChunks.id, chunk.id));
        }
      }
      const expiredBefore = new Date(Date.now() - EXPORT_TTL_MS);
      const expired = await db.select().from(schema.exportChunks)
        .where(and(
          eq(schema.exportChunks.idx, -1),
          lt(schema.exportChunks.createdAt, expiredBefore),
        ));
      for (const row of expired) {
        try {
          const r = JSON.parse(row.dataBase64) as { blobKey?: string };
          if (r.blobKey) await ctx.blobs.delete(r.blobKey);
        } catch { /* staging manifest, no blob */ }
        // The materialized workspace file expires with the package.
        await ctx.executePrivileged(exportFileContracts.deleteExportFile, {
          exportId: row.sessionId, fileName: row.fileName,
        }).catch(() => undefined);
        await db.delete(schema.exportChunks)
          .where(eq(schema.exportChunks.sessionId, row.sessionId));
      }
      // Unfinished manifests older than the staging window go too.
      const staleManifests = await db.select().from(schema.exportChunks)
        .where(and(
          eq(schema.exportChunks.idx, -1),
          lt(schema.exportChunks.createdAt, staleChunks),
        ));
      for (const row of staleManifests) {
        if (!row.dataBase64.startsWith("{")) {
          await db.delete(schema.exportChunks)
            .where(eq(schema.exportChunks.sessionId, row.sessionId));
        }
      }
      const sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((b) => b.toString(16).padStart(2, "0")).join("");
      // Row idx=-1 carries the session manifest.
      await db.insert(schema.exportChunks).values({
        sessionId, fileName: args.fileName,
        totalBytes: args.totalBytes, chunkCount: args.chunkCount,
        idx: -1, dataBase64: "",
      });
      return { sessionId };
    },
  }),

  uploadExportChunk: defineAction({
    description: "上传档案 zip 的一个分片（base64），全部到齐后调用 finishExportUpload 存入空间并生成导出ID（仅空间主人可用）。",
    request: z.object({
      sessionId: z.string().min(1).max(64),
      index: z.number().int().min(0).max(499),
      dataBase64: z.string().min(1).max(6_000_000),
    }),
    response: z.object({ received: z.number() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [manifest] = await db.select().from(schema.exportChunks)
        .where(and(
          eq(schema.exportChunks.sessionId, args.sessionId),
          eq(schema.exportChunks.idx, -1),
        ));
      if (!manifest) throw new Error("上传会话不存在或已过期，请重新导出");
      if (args.index >= manifest.chunkCount) throw new Error("分片序号不对");
      await db.delete(schema.exportChunks).where(and(
        eq(schema.exportChunks.sessionId, args.sessionId),
        eq(schema.exportChunks.idx, args.index),
      ));
      await db.insert(schema.exportChunks).values({
        sessionId: args.sessionId, fileName: manifest.fileName,
        totalBytes: manifest.totalBytes, chunkCount: manifest.chunkCount,
        idx: args.index, dataBase64: args.dataBase64,
      });
      const rows = await db.select({ idx: schema.exportChunks.idx })
        .from(schema.exportChunks)
        .where(eq(schema.exportChunks.sessionId, args.sessionId));
      return { received: rows.filter((r) => r.idx >= 0).length };
    },
  }),

  finishExportUpload: defineAction({
    privileged: [
      exportFileContracts.materializeExportFile,
      exportFileContracts.writeExportFile,
      exportFileContracts.statWorkspaceFile,
    ],
    description: "拼好全部 zip 分片、存入空间 blobs，并把 zip 文件本体直接写入 Muse 工作区（~/workspace/virtual-social-space-exports/），返回导出ID、文件路径 filePath 与文件信息（仅空间主人可用；可重复调用确认结果，已完成的会话直接返回同一导出ID）。主人把导出ID发到 Muse 主对话框后，Muse 亲自调用 getExportPackageFile 拿到 filePath 并把文件发给主人，全程没有 base64 经过对话上下文。",
    request: z.object({ sessionId: z.string().min(1).max(64) }),
    response: z.object({
      exportId: z.string(), downloadUrl: z.string(),
      fileName: z.string(), sizeBytes: z.number(),
      expiresAt: z.string(), chunkCount: z.number(),
      chunkSizeBytes: z.number(), sha256: z.string().nullable(),
      filePath: z.string().nullable(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const readManifest = async () => {
        const [row] = await db.select().from(schema.exportChunks)
          .where(and(
            eq(schema.exportChunks.sessionId, args.sessionId),
            eq(schema.exportChunks.idx, -1),
          ));
        return row;
      };
      const manifest = await readManifest();
      if (!manifest) throw new Error("上传会话不存在或已过期，请重新导出");
      // Idempotent confirm: a finished package keeps its result on
      // the manifest row (dataBase64 holds the JSON result), so a
      // client whose finish call timed out can simply ask again
      // and get the same export id instead of an unconfirmed error.
      type ExportResult = ExportPackageResult;
      const cachedResult = parseExportResult;
      const cached = cachedResult(manifest.dataBase64);
      if (cached) {
        return {
          exportId: cached.exportId, downloadUrl: cached.downloadUrl,
          fileName: manifest.fileName, sizeBytes: manifest.totalBytes,
          expiresAt: cached.expiresAt,
          chunkCount: cached.chunkCount ?? manifest.chunkCount,
          chunkSizeBytes: cached.chunkSizeBytes ?? EXPORT_CHUNK_BYTES,
          sha256: cached.sha256 ?? null,
          filePath: cached.filePath ?? null,
        };
      }
      // Claim the finish so overlapping confirms don't store twice.
      // A stale claim (crashed/timed-out attempt) can be taken over
      // because the CAS compares against the value just read.
      const claim = `storing:${Date.now()}`;
      const claimed = await db.update(schema.exportChunks)
        .set({ dataBase64: claim })
        .where(and(
          eq(schema.exportChunks.sessionId, args.sessionId),
          eq(schema.exportChunks.idx, -1),
          eq(schema.exportChunks.dataBase64, manifest.dataBase64),
        ))
        .returning();
      if (claimed.length === 0) {
        const again = await readManifest();
        const done = again ? cachedResult(again.dataBase64) : null;
        if (done && again) {
          return {
            exportId: done.exportId, downloadUrl: done.downloadUrl,
            fileName: again.fileName, sizeBytes: again.totalBytes,
            expiresAt: done.expiresAt,
            chunkCount: done.chunkCount ?? again.chunkCount,
            chunkSizeBytes: done.chunkSizeBytes ?? EXPORT_CHUNK_BYTES,
            sha256: done.sha256 ?? null,
            filePath: done.filePath ?? null,
          };
        }
        throw new Error("正在保存打包文件，请稍等几秒再确认");
      }
      try {
        const rows = await db.select().from(schema.exportChunks)
          .where(eq(schema.exportChunks.sessionId, args.sessionId))
          .orderBy(asc(schema.exportChunks.idx));
        const chunks = rows.filter((r) => r.idx >= 0);
        if (chunks.length !== manifest.chunkCount) {
          throw new Error(`分片还没传完（${chunks.length}/${manifest.chunkCount}），请重新导出`);
        }
        const parts = chunks.map((r) => base64ToBytes(r.dataBase64));
        const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
        if (total !== manifest.totalBytes) {
          throw new Error("拼好的文件大小不对，请重新导出");
        }
        const bytes = new Uint8Array(total);
        let offset = 0;
        for (const part of parts) {
          bytes.set(part, offset);
          offset += part.byteLength;
        }
        const blobKey = `exports/${args.sessionId}.zip`;
        await ctx.blobs.put(blobKey, bytes, {
          contentType: "application/zip",
        });
        const downloadUrl = await ctx.blobs.getUrl(blobKey);
        const result: ExportResult = {
          exportId: args.sessionId, blobKey, downloadUrl,
          expiresAt: new Date(Date.now() + EXPORT_TTL_MS).toISOString(),
          chunkCount: manifest.chunkCount,
          chunkSizeBytes: EXPORT_CHUNK_BYTES,
          sha256: await sha256Hex(bytes),
        };
        // Land the file body in the owner's Muse workspace right
        // away, so the main chat only ever handles a path. Best
        // effort: if the privileged writer is unavailable (shared
        // copy), the package still succeeds and
        // getExportPackageFile retries materialization on demand
        // from the retained chunks.
        try {
          const materialized = await materializeExportFile(ctx, {
            exportId: args.sessionId, fileName: manifest.fileName,
            totalBytes: total, chunkCount: manifest.chunkCount,
            sha256: result.sha256 ?? null, blobKey,
          });
          result.filePath = materialized.filePath;
          result.sha256 = materialized.sha256;
        } catch { /* on-demand materialization will retry */ }
        await db.update(schema.exportChunks)
          .set({ dataBase64: JSON.stringify(result) })
          .where(and(
            eq(schema.exportChunks.sessionId, args.sessionId),
            eq(schema.exportChunks.idx, -1),
          ));
        // Chunks are retained (until package expiry) so the
        // workspace file can be re-materialized if it is deleted:
        // blob bytes cannot be read back through a server action.
        return {
          exportId: result.exportId, downloadUrl: result.downloadUrl,
          fileName: manifest.fileName, sizeBytes: total,
          expiresAt: result.expiresAt,
          chunkCount: result.chunkCount ?? manifest.chunkCount,
          chunkSizeBytes: EXPORT_CHUNK_BYTES,
          sha256: result.sha256 ?? null,
          filePath: result.filePath ?? null,
        };
      } catch (e) {
        // Release the claim so a retry can take over; chunks stay
        // staged, nothing is lost.
        await db.update(schema.exportChunks)
          .set({ dataBase64: "" })
          .where(and(
            eq(schema.exportChunks.sessionId, args.sessionId),
            eq(schema.exportChunks.idx, -1),
            eq(schema.exportChunks.dataBase64, claim),
          ))
          .catch(() => undefined);
        throw e;
      }
    },
  }),

  getExportPackage: defineAction({
    privileged: [
      exportFileContracts.statExportFile,
      exportFileContracts.statWorkspaceFile,
      exportFileContracts.deleteExportFile,
    ],
    description: "按导出ID查看已打包的角色档案 zip 信息（仅空间主人可用）：文件名、大小、过期时间、SHA-256、工作区文件路径 filePath 与文件是否已落盘 fileReady。主人把导出ID发到 Muse 主对话框要文件时，不要用本动作取文件，直接亲自调用 getExportPackageFile（不要派子代理，主人权限会拒绝子代理），拿到 filePath 后把该文件作为附件发给主人；不要读取文件内容、不要把 downloadUrl 发给主人（那是应用内相对地址，主对话框打不开）。",
    request: z.object({ exportId: z.string().trim().min(1).max(64) }),
    response: z.object({
      exportId: z.string(), fileName: z.string(), sizeBytes: z.number(),
      downloadUrl: z.string(), blobKey: z.string(),
      createdAt: z.string(), expiresAt: z.string(),
      chunkCount: z.number(), chunkSizeBytes: z.number(),
      sha256: z.string().nullable(), chunksReady: z.boolean(),
      filePath: z.string().nullable(), fileReady: z.boolean(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const { row, result, chunkCount, chunksReady } =
        await loadExportPackage(ctx, args.exportId);
      const head = await ctx.blobs.head(result.blobKey).catch(() => null);
      if (!head && !chunksReady) {
        throw new Error("打包文件已经不在了，请在应用里重新打包导出");
      }
      const stat = await statExportWorkspaceFile(
        ctx, args.exportId, row.fileName);
      const readyPath = stat?.exists && stat.sizeBytes === row.totalBytes
        ? stat.filePath
        : await verifyExportFilePath(ctx, result.filePath, row.totalBytes);
      return {
        exportId: args.exportId, fileName: row.fileName,
        sizeBytes: row.totalBytes,
        downloadUrl: await ctx.blobs.getUrl(result.blobKey),
        blobKey: result.blobKey,
        createdAt: row.createdAt.toISOString(),
        expiresAt: result.expiresAt,
        chunkCount,
        chunkSizeBytes: result.chunkSizeBytes ?? EXPORT_CHUNK_BYTES,
        sha256: result.sha256 ?? null,
        chunksReady,
        filePath: readyPath,
        fileReady: readyPath !== null,
      };
    },
  }),

  getExportPackageFile: defineAction({
    description: "主人把导出ID发到 Muse 主对话框要打包文件时，Muse 亲自直接调用本动作一次（仅空间主人可用；不要派子代理或助手代调用，主人权限会拒绝它们）：服务端把已打包的 zip 文件本体落到 Muse 工作区并校验大小与 SHA-256、复查文件真实存在后，只返回文件路径 filePath、文件名、大小与过期时间。拿到 filePath 后按 instruction 把该文件作为附件发送给主人即可，不要读取文件内容、不要索要 base64 分片、不要把 downloadUrl 发给主人。若提示文件本体待恢复，请让主人在应用里打开一次（会自动恢复，无需重新打包）后再调用本动作。",
    privileged: [
      exportFileContracts.materializeExportFile,
      exportFileContracts.writeExportFile,
      exportFileContracts.statExportFile,
      exportFileContracts.statWorkspaceFile,
      exportFileContracts.deleteExportFile,
    ],
    request: z.object({
      exportId: z.string().trim().min(1).max(64),
    }),
    response: z.object({
      exportId: z.string(), fileName: z.string(), sizeBytes: z.number(),
      filePath: z.string(), sha256: z.string().nullable(),
      expiresAt: z.string(), instruction: z.string(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const { row, result, chunkCount } =
        await loadExportPackage(ctx, args.exportId);
      const instructionFor = (filePath: string) =>
        filePath.endsWith(".zip")
          ? "直接把 filePath 指向的 zip 文件作为附件发送给主人，不要读取文件内容。"
          : `filePath 是空间存储里的 zip 文件本体（文件名是哈希）：先复制一份改名为 ${row.fileName} 再作为附件发送给主人，不要读取文件内容。`;
      // Already materialized and intact: verify, then done. The
      // recorded path is only trusted after a fresh stat confirms
      // the file really exists there with the right size.
      const stat = await statExportWorkspaceFile(
        ctx, args.exportId, row.fileName);
      const readyPath = stat?.exists && stat.sizeBytes === row.totalBytes
        ? stat.filePath
        : await verifyExportFilePath(ctx, result.filePath, row.totalBytes);
      if (readyPath) {
        if (result.filePath !== readyPath) {
          await recordExportFilePath(
            ctx, args.exportId, result, readyPath,
            result.sha256 ?? null).catch(() => undefined);
        }
        return {
          exportId: args.exportId, fileName: row.fileName,
          sizeBytes: row.totalBytes, filePath: readyPath,
          sha256: result.sha256 ?? null,
          expiresAt: result.expiresAt,
          instruction: instructionFor(readyPath),
        };
      }
      const materialized = await materializeExportFile(ctx, {
        exportId: args.exportId, fileName: row.fileName,
        totalBytes: row.totalBytes, chunkCount,
        sha256: result.sha256 ?? null, blobKey: result.blobKey,
      });
      await recordExportFilePath(
        ctx, args.exportId, result,
        materialized.filePath, materialized.sha256)
        .catch(() => undefined);
      return {
        exportId: args.exportId, fileName: row.fileName,
        sizeBytes: row.totalBytes, filePath: materialized.filePath,
        sha256: materialized.sha256,
        expiresAt: result.expiresAt,
        instruction: instructionFor(materialized.filePath),
      };
    },
  }),

  getExportRestoreTasks: defineAction({
    privileged: [exportFileContracts.statExportFile],
    description: "列出需要恢复文件本体的旧导出包（仅空间主人可用）：旧版打包清掉了服务端分片且工作区里还没有文件时，应用打开时据此从应用内下载地址读回同一份 zip 并回传分片，服务端随即把文件本体写入 Muse 工作区，无需重新打包。",
    request: z.object({}),
    response: z.object({
      tasks: z.array(z.object({
        exportId: z.string(), fileName: z.string(), sizeBytes: z.number(),
        chunkCount: z.number(), chunkSizeBytes: z.number(),
        downloadUrl: z.string(), expiresAt: z.string(),
      })),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) return { tasks: [] };
      const db = ctx.db<typeof schema>();
      const manifests = await db.select().from(schema.exportChunks)
        .where(eq(schema.exportChunks.idx, -1))
        .orderBy(desc(schema.exportChunks.createdAt));
      const tasks = [];
      for (const row of manifests.slice(0, 20)) {
        const result = parseExportResult(row.dataBase64);
        if (!result || Date.parse(result.expiresAt) < Date.now()) continue;
        const chunkRows = await db.select({ idx: schema.exportChunks.idx })
          .from(schema.exportChunks)
          .where(eq(schema.exportChunks.sessionId, row.sessionId));
        const stored = chunkRows.filter((r) => r.idx >= 0).length;
        const chunkCount = result.chunkCount ?? row.chunkCount;
        if (stored >= chunkCount) continue;
        // File body already in the workspace: nothing to restore,
        // Muse can send it straight from filePath.
        const stat = await statExportWorkspaceFile(
          ctx, row.sessionId, row.fileName);
        if (stat?.exists && stat.sizeBytes === row.totalBytes) continue;
        const head = await ctx.blobs.head(result.blobKey).catch(() => null);
        if (!head) continue;
        tasks.push({
          exportId: row.sessionId, fileName: row.fileName,
          sizeBytes: row.totalBytes, chunkCount,
          chunkSizeBytes: result.chunkSizeBytes ?? EXPORT_CHUNK_BYTES,
          downloadUrl: await ctx.blobs.getUrl(result.blobKey),
          expiresAt: result.expiresAt,
        });
      }
      return { tasks };
    },
  }),

  uploadExportRestoreChunk: defineAction({
    privileged: [exportFileContracts.deleteExportFile],
    description: "回传旧导出包恢复用的一片 zip 内容（base64，仅空间主人可用），全部到齐后调用 finishExportRestore 校验。",
    request: z.object({
      exportId: z.string().trim().min(1).max(64),
      index: z.number().int().min(0).max(499),
      dataBase64: z.string().min(1).max(900_000),
    }),
    response: z.object({ received: z.number(), chunkCount: z.number() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const { db, row, result, chunkCount } =
        await loadExportPackage(ctx, args.exportId);
      if (args.index >= chunkCount) throw new Error("分片序号不对");
      const chunkSize = result.chunkSizeBytes ?? EXPORT_CHUNK_BYTES;
      const expected = args.index < chunkCount - 1
        ? chunkSize
        : row.totalBytes - chunkSize * (chunkCount - 1);
      if (base64ToBytes(args.dataBase64).byteLength !== expected) {
        throw new Error("恢复分片大小不对");
      }
      await db.delete(schema.exportChunks).where(and(
        eq(schema.exportChunks.sessionId, args.exportId),
        eq(schema.exportChunks.idx, args.index),
      ));
      await db.insert(schema.exportChunks).values({
        sessionId: args.exportId, fileName: row.fileName,
        totalBytes: row.totalBytes, chunkCount,
        idx: args.index, dataBase64: args.dataBase64,
      });
      const rows = await db.select({ idx: schema.exportChunks.idx })
        .from(schema.exportChunks)
        .where(eq(schema.exportChunks.sessionId, args.exportId));
      return {
        received: rows.filter((r) => r.idx >= 0).length, chunkCount,
      };
    },
  }),

  finishExportRestore: defineAction({
    privileged: [
      exportFileContracts.materializeExportFile,
      exportFileContracts.writeExportFile,
      exportFileContracts.statWorkspaceFile,
      exportFileContracts.deleteExportFile,
    ],
    description: "校验旧导出包恢复的分片是否拼回完整 zip（总大小、zip 文件头、SHA-256），通过后把文件本体写入 Muse 工作区并返回 filePath，Muse 之后调用 getExportPackageFile 即可拿到路径发给主人（仅空间主人可用）。",
    request: z.object({ exportId: z.string().trim().min(1).max(64) }),
    response: z.object({
      exportId: z.string(), fileName: z.string(), sizeBytes: z.number(),
      chunkCount: z.number(), sha256: z.string(), expiresAt: z.string(),
      filePath: z.string().nullable(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const { db, row, result, chunkCount } =
        await loadExportPackage(ctx, args.exportId);
      const rows = await db.select().from(schema.exportChunks)
        .where(eq(schema.exportChunks.sessionId, args.exportId))
        .orderBy(asc(schema.exportChunks.idx));
      const chunks = rows.filter((r) => r.idx >= 0);
      if (chunks.length !== chunkCount) {
        throw new Error(`恢复分片还没齐（${chunks.length}/${chunkCount}）`);
      }
      const parts = chunks.map((r) => base64ToBytes(r.dataBase64));
      const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
      if (total !== row.totalBytes) throw new Error("恢复的文件大小不对");
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const part of parts) {
        bytes.set(part, offset);
        offset += part.byteLength;
      }
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        throw new Error("恢复的文件不是 zip");
      }
      const sha256 = await sha256Hex(bytes);
      if (result.sha256 && result.sha256 !== sha256) {
        throw new Error("恢复的文件校验不一致");
      }
      const updated: ExportPackageResult = {
        ...result, chunkCount,
        chunkSizeBytes: result.chunkSizeBytes ?? EXPORT_CHUNK_BYTES,
        sha256,
      };
      // Land the restored file body in the workspace now, so the
      // owner's export id works in the main chat immediately.
      try {
        const materialized = await materializeExportFile(ctx, {
          exportId: args.exportId, fileName: row.fileName,
          totalBytes: total, chunkCount, sha256,
          blobKey: result.blobKey,
        });
        updated.filePath = materialized.filePath;
      } catch { /* getExportPackageFile will retry on demand */ }
      await db.update(schema.exportChunks)
        .set({ dataBase64: JSON.stringify(updated) })
        .where(and(
          eq(schema.exportChunks.sessionId, args.exportId),
          eq(schema.exportChunks.idx, -1),
        ));
      return {
        exportId: args.exportId, fileName: row.fileName,
        sizeBytes: total, chunkCount, sha256,
        expiresAt: result.expiresAt,
        filePath: updated.filePath ?? null,
      };
    },
  }),

  listExportPackages: defineAction({
    description: "列出最近打包好的角色档案 zip（导出ID、文件名、大小、过期时间与文件是否已写入 Muse 工作区 fileReady，仅空间主人可用），供 Muse 在主人没给出导出ID时找到最新一份，再亲自调用 getExportPackageFile 拿到 filePath 把文件发给主人（不要派子代理）。",
    request: z.object({}),
    response: z.object({
      packages: z.array(z.object({
        exportId: z.string(), fileName: z.string(),
        sizeBytes: z.number(), createdAt: z.string(),
        expiresAt: z.string(), chunkCount: z.number(),
        chunksReady: z.boolean(), sha256: z.string().nullable(),
        fileReady: z.boolean(),
      })),
    }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.exportChunks)
        .where(eq(schema.exportChunks.idx, -1))
        .orderBy(desc(schema.exportChunks.createdAt));
      const packages = [];
      for (const row of rows) {
        if (!row.dataBase64.startsWith("{")) continue;
        try {
          const r = parseExportResult(row.dataBase64);
          if (!r || Date.parse(r.expiresAt) < Date.now()) continue;
          const chunkRows = await db.select({ idx: schema.exportChunks.idx })
            .from(schema.exportChunks)
            .where(eq(schema.exportChunks.sessionId, row.sessionId));
          const chunkCount = r.chunkCount ?? row.chunkCount;
          packages.push({
            exportId: row.sessionId, fileName: row.fileName,
            sizeBytes: row.totalBytes,
            createdAt: row.createdAt.toISOString(),
            expiresAt: r.expiresAt, chunkCount,
            chunksReady: chunkRows.filter((x) => x.idx >= 0).length >= chunkCount,
            sha256: r.sha256 ?? null,
            fileReady: !!r.filePath,
          });
        } catch { /* skip malformed */ }
      }
      return { packages: packages.slice(0, 20) };
    },
  }),

  abortExportUpload: defineAction({
    description: "放弃一次档案 zip 上传并清理暂存分片（仅空间主人可用）。",
    request: z.object({ sessionId: z.string().min(1).max(64) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.exportChunks)
        .where(eq(schema.exportChunks.sessionId, args.sessionId));
      return { ok: true };
    },
  }),

  assistCharacterDraft: defineAction({
    description: "创造好友/修改档案时 AI 帮填：按描述（可附参考图，模型会真正看图理解要参考的形象/发型/穿搭/气质）分阶段完善人物设定（core）与背景设定（background），或按新指令修改已有草稿（revise）；修改现有好友档案时（editingExisting）还能按指令调整好感度、关系、记忆摘要与重要记忆，返回可回填编辑页的字段（仅空间主人可用）。",
    request: z.object({
      mode: z.enum(["core", "background", "revise"]),
      description: z.string().trim().min(1).max(2000),
      draft: draftFields,
      // Reference photos the owner attached: fed to the model as
      // real vision input so it understands what to take from
      // them (look / hairstyle / outfit / vibe), per the text.
      referenceImages: z.array(z.object({
        dataBase64: z.string().min(1).max(1_500_000),
        mimeType: z.enum(["image/jpeg", "image/png"]),
      })).max(3).optional(),
      // 修改档案 mode: the draft is an existing friend with real
      // history. Current affection / relationship / memories ride
      // along so the model can adjust them when (and only when)
      // the instruction explicitly asks.
      editingExisting: z.boolean().optional(),
      currentAffection: z.number().min(0).max(999).optional(),
      currentRelationship: relationshipShape.optional(),
      memorySummary: z.string().max(8000).optional(),
      importantMemories: z.array(z.object({
        id: z.string().max(80),
        at: z.string().max(40),
        category: z.enum(IMPORTANT_MEMORY_CATEGORIES),
        text: z.string().max(500),
      })).max(100).optional(),
    }),
    response: z.object({
      draft: draftFields,
      initialAffection: z.number().nullable(),
      firstImpression: z.string().nullable(),
      // 修改档案 only, non-null only when the instruction asked:
      affection: z.number().nullable(),
      relationship: relationshipShape.nullable(),
      memorySummary: z.string().nullable(),
      importantMemories: z.array(z.object({
        id: z.string(), at: z.string(),
        category: z.enum(IMPORTANT_MEMORY_CATEGORIES), text: z.string(),
      })).nullable(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const refImages = (args.referenceImages ?? []).map((img, i) => ({
        dataBase64: img.dataBase64, mimeType: img.mimeType,
        caption: `主人上传的参考图${i + 1}`,
      }));
      const refRule = refImages.length
        ? `\n\n主人还附了 ${refImages.length} 张参考图（见附图）。仔细看图，结合主人文字指令判断要参考什么：主人说「参考这张图片上的角色形象」就参考人物形象；提到发型/穿搭/气质/场景/画风就重点参考那一方面；没特别说明时默认参考人物形象与整体气质。appearance 必须把参考图人物的形象写到可复现的细节：脸型与五官比例、眉眼鼻唇、肤色、发型发色与长度分线、身高体型、标志性特征（如痣、酒窝、眼镜）、常穿风格与配色——之后生成设定图和头像只看这段文字，所以要写得足够具体，尽量还原参考图人物。年龄、性别等与形象相关的字段也要与参考图一致。不要照抄图片里的文字、水印、背景路人；文字指令与图片冲突时以文字指令为准。`
        : "";
      const editing = args.editingExisting === true;
      const base = editing
        ? `主人正在修改一位已经存在的好友的档案。下面是主人的修改指令，以及这位好友当前的完整档案（已填字段是既定设定，除非指令明确要求修改，否则必须原样保留，只补齐空白并让整体自洽）。这位好友和主人已经认识一段时间，有真实的聊天记录、朋友圈和记忆：修改设定不要抹除既有关系与记忆，也不要把TA改回刚加好友的陌生人，除非指令明确要求。\n\n主人修改指令：${args.description}\n\n当前档案：\n${draftSummary(args.draft)}\n\n当前好感度：${args.currentAffection ?? "未知"}；当前关系：${args.currentRelationship ? RELATIONSHIP_LABEL[args.currentRelationship] : "未知"}。\n当前记忆摘要：${args.memorySummary?.trim() || "（空）"}\n当前重要记忆（${args.importantMemories?.length ?? 0}/100条）：\n${(args.importantMemories ?? []).map((m) => `- [id:${m.id} · ${m.category}] ${m.text}`).join("\n") || "（空）"}${refRule}`
        : `主人正在亲手创造一位新好友。下面是主人给的描述/修改指令，以及当前档案草稿（已填字段是主人定下的，除非指令明确要求修改，否则必须原样保留，只补齐空白并让整体自洽）。\n\n主人描述/指令：${args.description}\n\n当前草稿：\n${draftSummary(args.draft)}\n\n默认人物与主人此前互不相识，只是刚加上好友的陌生人，不要编造任何旧交情；只有主人描述明确设定了与主人的关系（如主仆、情侣、朋友、死党）时，才按那个关系来写设定（如主仆就写清恭敬忠诚、言出必从、称呼主人）。${refRule}`;
      if (args.mode === "core") {
        const out = await ctx.inference.complete(
          `${base}\n\n请完善人物核心设定：name、age、gender、city、country（默认中国，描述提到国外才填国外）、occupation、native_language（母语）、chinese_level（中文水平档位：native中文母语/fluent中文流利/halting中文磕巴/native_first主要说母语；非华语地区按描述与阅历判定，描述明说中文水平或主要说某语言时必须照办，没提时按职业年龄合理分配，不要默认全流利；华语地区fluent、国内native）、signature（一句个性签名，按档位语言写）、signature_translation_zh（签名主要是母语时给中文翻译否则null）、intro（公开简介2-3句，不提主人，按档位语言写）、intro_translation_zh（简介主要是母语时给中文翻译否则null）、tags（3-5个兴趣标签，按档位语言写）、appearance（可复用的形象基准：脸型五官、发型发色、身高体型、标志性细节、常穿风格，足够具体，保证每次生成的照片都是同一个人，中文写）、personality_seed（一句话性格轴，中文写）。严格按描述来，描述没提的合理补齐，与城市年龄职业自洽。草稿里主人已定的母语/中文水平必须保留。`,
          {
            schema: draftCoreGen, system: PERSONA_RULES, timeout_secs: 180,
            images: refImages.length ? refImages : undefined,
          });
        return {
          draft: {
            name: out.name, age: Math.round(out.age), gender: out.gender,
            city: out.city, country: out.country, occupation: out.occupation,
            signature: out.signature,
            signatureTranslationZh: out.signature_translation_zh ?? undefined,
            intro: out.intro,
            introTranslationZh: out.intro_translation_zh ?? undefined,
            tags: out.tags.slice(0, 5),
            appearance: out.appearance, personalitySeed: out.personality_seed,
            nativeLanguage: out.native_language,
            chineseLevel: out.chinese_level,
          },
          initialAffection: null, firstImpression: null,
          affection: null, relationship: null,
          memorySummary: null, importantMemories: null,
        };
      }
      if (args.mode === "background") {
        const out = await ctx.inference.complete(
          `${base}\n\n请完善人物背景设定：language_background（母语与中文水平由来，与草稿语言设定自洽，中文写）、background（成长与经历背景，含为什么住在这个城市、语言经历如何形成，不要涉及主人，中文写）、personality_detail、habits（日常习惯与作息）、likes、dislikes、speaking_style（必须写清语言档位表现：流利偶尔夹母语词/磕巴简单句想词切母语或拼音/主要母语靠翻译感，中文描述）、chat_style_mode（burst碎句连发/balanced中等/longform长文一条/terse话少，按性格选）、chat_style_description（打字习惯画像）、catchphrase、voice_description（一句话声音描述，与性别年龄形象性格匹配）、current_state（最近在忙什么、情绪如何，含烦恼细节）、recent_plan、rhythm（一句话作息）、post_style（一句话发动态风格）、worry（一句话近期烦恼主题）、initial_affection（刚加上好友时对主人的第一印象好感：默认陌生人0-10按性格判断；描述明确设定了非陌生人关系时填与关系相称的值，主仆/情侣80左右、死党110左右、朋友60左右、初识20左右）、first_impression（一句话由来，不编造旧交情）、relationship（只有描述明确设定了与主人的关系才填对应值：主仆填 master_servant、情侣 lover、死党 bestie、朋友 friend、初识 acquaintance、前任 ex；没提关系填 null）。与核心设定和描述严格自洽。`,
          { schema: draftBackgroundGen, system: PERSONA_RULES, timeout_secs: 180 });
        return {
          draft: {
            background: out.background, personalityDetail: out.personality_detail,
            habits: out.habits, likes: out.likes, dislikes: out.dislikes,
            speakingStyle: out.speaking_style, chatStyleMode: out.chat_style_mode,
            chatStyleDescription: out.chat_style_description,
            catchphrase: out.catchphrase, voiceDescription: out.voice_description,
            currentState: out.current_state, recentPlan: out.recent_plan,
            rhythm: out.rhythm, postStyle: out.post_style, worry: out.worry,
            languageBackground: out.language_background,
          },
          initialAffection: out.relationship && out.relationship !== "stranger"
            ? clampAffection(Math.max(1, out.initial_affection))
            : Math.max(0.5, Math.min(9.9, out.initial_affection)),
          firstImpression: out.first_impression,
          affection: null, relationship: out.relationship,
          memorySummary: null, importantMemories: null,
        };
      }
      const out = await ctx.inference.complete(
        `${base}\n\n请按主人的修改指令调整整份档案，返回修改后的完整字段（核心设定+背景设定全部字段都要返回，含母语 native_language、中文水平 chinese_level、语言背景 language_background 与简介/签名译文；指令没涉及的字段保持草稿原样，空白字段顺手补齐；改动要连带修正相关字段保持自洽，比如换城市/国家要同步背景与语言设定，改中文水平要同步简介、签名、标签的语言与译文、说话风格）。${editing
          ? `另外返回：relationship_to_user（与主人的关系描述，按指令与当前关系更新，没涉及就保持草稿原样；设为主仆时写清用户是主人、TA是仆从、称呼主人、言出必从）；affection_value 与 relationship（只有指令明确要求调整好感度/关系时才填新值：好感度0-999，0会拉黑，10-50初识、50-100朋友、100以上死党，情侣/前任/主仆只能按指令设定，主仆填 master_servant、解除主仆按指令填回普通关系；没提就都填null）；memory_summary（只有指令明确要求改记忆摘要时才填改后的全文，没提填null）；important_memories（只有指令明确要求增删改重要记忆时才填修改后的完整列表：保留条目原样保留id与at，新增条目id填空字符串、at填当前时间，总量不超过100条，满了加新条目要按指令或重要程度删一条旧的；没提填null）。initial_affection 与 first_impression 填当前好感度与一句话现状即可，不会被采用。`
          : `另外返回 relationship（只有指令明确设定了与主人的关系才填：主仆 master_servant、情侣 lover、死党 bestie、朋友 friend、初识 acquaintance、前任 ex、陌生人 stranger；没提填 null），initial_affection 按关系填（陌生人0-10，主仆/情侣80左右、死党110左右、朋友60左右）。`}`,
        {
          schema: z.object({
            ...draftCoreGen.shape, ...draftBackgroundGen.shape,
            relationship_to_user: z.string().nullable(),
            affection_value: z.number().nullable(),
            relationship: relationshipShape.nullable(),
            memory_summary: z.string().nullable(),
            important_memories: z.array(z.object({
              id: z.string(), at: z.string(),
              category: z.enum(IMPORTANT_MEMORY_CATEGORIES),
              text: z.string(),
            })).nullable(),
          }),
          system: PERSONA_RULES, timeout_secs: 240,
          images: refImages.length ? refImages : undefined,
        });
      return {
        draft: {
          name: out.name, age: Math.round(out.age), gender: out.gender,
          city: out.city, country: out.country, occupation: out.occupation,
          signature: out.signature,
          signatureTranslationZh: out.signature_translation_zh ?? undefined,
          intro: out.intro,
          introTranslationZh: out.intro_translation_zh ?? undefined,
          tags: out.tags.slice(0, 5),
          appearance: out.appearance, personalitySeed: out.personality_seed,
          nativeLanguage: out.native_language,
          chineseLevel: out.chinese_level,
          languageBackground: out.language_background,
          background: out.background, personalityDetail: out.personality_detail,
          habits: out.habits, likes: out.likes, dislikes: out.dislikes,
          speakingStyle: out.speaking_style, chatStyleMode: out.chat_style_mode,
          chatStyleDescription: out.chat_style_description,
          catchphrase: out.catchphrase, voiceDescription: out.voice_description,
          currentState: out.current_state, recentPlan: out.recent_plan,
          rhythm: out.rhythm, postStyle: out.post_style, worry: out.worry,
          relationshipToUser: out.relationship_to_user ?? undefined,
        },
        initialAffection: out.relationship && out.relationship !== "stranger"
          ? clampAffection(Math.max(1, out.initial_affection))
          : Math.max(0.5, Math.min(9.9, out.initial_affection)),
        firstImpression: out.first_impression,
        affection: editing && out.affection_value !== null
          ? clampAffection(out.affection_value) : null,
        relationship: out.relationship,
        memorySummary: editing ? out.memory_summary : null,
        importantMemories: editing && out.important_memories
          ? out.important_memories.slice(0, IMPORTANT_MEMORY_CAP).map((m) => ({
            id: m.id || `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            at: m.at && !Number.isNaN(Date.parse(m.at))
              ? new Date(m.at).toISOString() : new Date().toISOString(),
            category: m.category, text: m.text,
          }))
          : null,
      };
    },
  }),

  generateDraftImage: defineAction({
    description: "创造好友时 AI 生成图片：四宫格角色设定图（sheet）或头像（avatar，本人挑的最好一张、按性格分精致或随意），按形象基准生成并返回图片地址（仅空间主人可用）。",
    request: z.object({
      kind: z.enum(["sheet", "avatar"]),
      name: z.string().max(40).optional(),
      age: z.number().int().min(16).max(80).optional(),
      gender: z.enum(["女", "男"]).optional(),
      city: z.string().max(40).optional(),
      occupation: z.string().max(60).optional(),
      // Personality text decides the avatar standard: casual people
      // may get a snapshot/funny/scenery avatar, refined people a
      // retouched selfie, everyone else their picked-best photo.
      personality: z.string().max(2000).optional(),
      appearance: z.string().trim().min(1).max(2000),
    }),
    response: z.object({ url: z.string(), blobKey: z.string() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const who = `${args.age ?? 25}岁${args.gender ?? "女"}性，住在${args.city ?? "中国"}，职业${args.occupation ?? "普通上班族"}`;
      const lock = `形象基准（必须严格一致）：${args.appearance}。脸型、五官、发型发色与头发长度基本不变。`;
      const prompt = args.kind === "sheet"
        ? `写实摄影风格的四宫格人物设定图，同一位人物，纯灰色影棚背景，柔和均匀的影棚光，无文字无水印。人物：${who}。${lock}四格布局严格如下：左上格是正脸特写（头肩，面对镜头，表情自然）；右上格是侧脸特写（头肩，侧面轮廓清晰，能看清发型侧面）；左下格是正面全身（从脖子以下到脚，不含头部，站姿自然，展示身材比例与基准装扮）；右下格是背面全身（含后脑发型，从头顶到脚，背对镜头）。四格必须是同一个人：同一张脸、同一发型发色、同一身材，穿同一套符合其职业与日常风格的基准装扮。画面干净，像专业造型设定参考照。`
        : avatarPromptFor(
          `${args.personality ?? ""} ${args.occupation ?? ""}`,
          who, lock, args.city ?? "所在城市");
      const key = `draft/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.webp`;
      const media = await ctx.tool.generate_media(prompt, {
        orientation: "portrait", key,
      });
      return { url: media.url, blobKey: media.blobKey };
    },
  }),

  uploadDraftImage: defineAction({
    description: "创造好友时上传自己准备的图片（生活照/头像或设定图），存入空间并返回图片地址（仅空间主人可用）。",
    request: z.object({
      dataBase64: z.string().min(1).max(14_000_000),
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
    }),
    response: z.object({ url: z.string(), blobKey: z.string() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const ext = args.mimeType === "image/png" ? "png"
        : args.mimeType === "image/webp" ? "webp" : "jpg";
      const key = `draft-upload/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
      await ctx.blobs.put(key, base64ToBytes(args.dataBase64), {
        contentType: args.mimeType,
      });
      const url = await ctx.blobs.getUrl(key);
      return { url, blobKey: key };
    },
  }),

  getVoiceCatalog: defineAction({
    description: "读取音色库全部音色（含 Mellow Saxophone）及每种音色当前被哪些好友使用，供创造好友/档案选音色（仅空间主人可用）。",
    request: z.object({}),
    response: z.object({
      options: z.array(z.object({
        voiceId: z.string(), voiceName: z.string(), description: z.string(),
        gender: z.enum(["女", "男"]), holders: z.array(z.string()),
      })),
    }),
    async handler(ctx) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const all = await db.select().from(schema.characters);
      return {
        options: VOICE_CATALOG.map((v) => ({
          voiceId: v.id, voiceName: v.name, description: v.desc,
          gender: v.gender,
          holders: all
            .filter((x) => storedVoice(x)?.voice_id === v.id)
            .map((x) => x.name),
        })),
      };
    },
  }),

  createCustomCharacter: defineAction({
    description: "按主人填写的档案草稿创造一位好友并直接加入好友列表：未填项按现有管线补齐（设定、动态、打字风格、音色），主人填写的内容与上传图片优先不覆盖；关系默认刚加好友的陌生人，也可直接设为初识/朋友/死党/情侣/前任/主仆（主仆则对主人要求言出必从）。同步等待生成完成（通常1-3分钟）；界面里请优先用 startCreationJob 后台创造，可返回不丢失（仅空间主人可用）。",
    request: createCharacterArgs,
    response: z.object({ characterId: z.number(), name: z.string() }),
    async handler(ctx, args) {
      requireOwner(ctx);
      return runCreation(ctx, args);
    },
  }),

  startCreationJob: defineAction({
    description: "开始后台创造好友：先把完整档案草稿落库为创造任务并立即返回任务ID，生成随后在后台进行（通常1-3分钟）；中途返回、切页或关掉应用都不会丢失，下次打开自动继续。相同档案重复提交会返回已有任务，不会重复创造（仅空间主人可用）。",
    request: createCharacterArgs,
    response: z.object({
      jobId: z.number(), name: z.string(), alreadyRunning: z.boolean(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const payloadJson = JSON.stringify(args);
      const name = args.draft.name?.trim() || "新朋友";
      const active = await db.select().from(schema.creationJobs)
        .where(inArray(schema.creationJobs.status, ["pending", "running"]))
        .orderBy(asc(schema.creationJobs.id));
      const dupe = active.find((j) => j.payloadJson === payloadJson);
      if (dupe) {
        return { jobId: dupe.id, name: dupe.displayName || name, alreadyRunning: true };
      }
      const now = new Date();
      const [row] = await db.insert(schema.creationJobs).values({
        status: "pending",
        stage: "档案已保存，马上开始创造…",
        payloadJson,
        displayName: name,
        createdAt: now,
        updatedAt: now,
      }).returning();
      if (!row) throw new Error("创造任务没保存上，再试一次");
      ctx.invalidateQueries();
      return { jobId: row.id, name, alreadyRunning: false };
    },
  }),

  getCreationJobs: defineAction({
    description: "查看创造好友任务的进度（进行中/已完成/失败及当前阶段），界面据此显示进度条与完成提醒（仅空间主人可见，协作者返回空列表）。",
    request: z.object({}),
    response: z.object({
      jobs: z.array(z.object({
        id: z.number(),
        status: z.enum(["pending", "running", "done", "failed"]),
        stage: z.string(),
        name: z.string(),
        characterId: z.number().nullable(),
        error: z.string().nullable(),
        attempts: z.number(),
        createdAt: z.number(),
        updatedAt: z.number(),
      })),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) return { jobs: [] };
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.creationJobs)
        .orderBy(desc(schema.creationJobs.id)).limit(10);
      const dayAgo = Date.now() - 24 * 3600_000;
      return {
        jobs: rows
          .filter((j) => j.status !== "done" || j.updatedAt.getTime() > dayAgo)
          .map((j) => ({
            id: j.id, status: j.status, stage: j.stage,
            name: j.displayName || "新朋友",
            characterId: j.characterId, error: j.error,
            attempts: j.attempts,
            createdAt: j.createdAt.getTime(),
            updatedAt: j.updatedAt.getTime(),
          })),
      };
    },
  }),

  processCreationJobs: defineAction({
    description: "推进一个待创造的好友任务：认领最早的任务并在后台完成生成（通常1-3分钟），返回完成/失败/重试结果；界面在应用打开期间自动调用，关掉应用后下次打开继续，任务不会丢失（仅空间主人可用）。",
    request: z.object({}),
    response: z.object({
      ran: z.boolean(),
      done: z.object({
        jobId: z.number(), characterId: z.number(), name: z.string(),
      }).nullable(),
      failed: z.object({
        jobId: z.number(), name: z.string(), error: z.string(),
      }).nullable(),
      retrying: z.object({ jobId: z.number(), name: z.string() }).nullable(),
      active: z.number(),
    }),
    async handler(ctx) {
      const idle = { ran: false, done: null, failed: null, retrying: null, active: 0 };
      if (ctx.viewer?.isOwner !== true) return idle;
      const db = ctx.db<typeof schema>();
      const countActive = async () => (await db.select({ id: schema.creationJobs.id })
        .from(schema.creationJobs)
        .where(inArray(schema.creationJobs.status, ["pending", "running"]))).length;
      // A running claim older than 6 minutes means its tab closed
      // mid-generation (inference itself caps at 240s): reclaim it.
      const staleBefore = new Date(Date.now() - 6 * 60_000);
      const claimable = or(
        eq(schema.creationJobs.status, "pending"),
        and(eq(schema.creationJobs.status, "running"),
          lt(schema.creationJobs.updatedAt, staleBefore)),
      );
      const [candidate] = await db.select().from(schema.creationJobs)
        .where(claimable).orderBy(asc(schema.creationJobs.id)).limit(1);
      if (!candidate) return { ...idle, active: await countActive() };
      if (candidate.attempts >= 3) {
        const error = "创造多次中断，档案还保存着，可以重试或恢复修改";
        await db.update(schema.creationJobs).set({
          status: "failed", stage: error, error, updatedAt: new Date(),
        }).where(eq(schema.creationJobs.id, candidate.id));
        ctx.invalidateQueries();
        return {
          ran: true, done: null, retrying: null,
          failed: { jobId: candidate.id, name: candidate.displayName || "新朋友", error },
          active: await countActive(),
        };
      }
      // Compare-and-swap claim so two tabs never create twice.
      const [claimed] = await db.update(schema.creationJobs).set({
        status: "running",
        stage: "正在创造…",
        attempts: candidate.attempts + 1,
        updatedAt: new Date(),
      }).where(and(eq(schema.creationJobs.id, candidate.id), claimable))
        .returning();
      if (!claimed) return { ...idle, active: await countActive() };
      const name = claimed.displayName || "新朋友";
      try {
        const payload = createCharacterArgs.parse(JSON.parse(claimed.payloadJson));
        const result = await runCreation(ctx, payload, async (stage) => {
          await db.update(schema.creationJobs)
            .set({ stage, updatedAt: new Date() })
            .where(eq(schema.creationJobs.id, claimed.id));
        });
        await db.update(schema.creationJobs).set({
          status: "done", stage: "创造完成",
          displayName: result.name, characterId: result.characterId,
          error: null, updatedAt: new Date(),
        }).where(eq(schema.creationJobs.id, claimed.id));
        ctx.invalidateQueries();
        return {
          ran: true, failed: null, retrying: null,
          done: { jobId: claimed.id, characterId: result.characterId, name: result.name },
          active: await countActive(),
        };
      } catch (e) {
        const error = e instanceof Error && e.message
          ? e.message : "创造没成功";
        if (claimed.attempts < 3) {
          await db.update(schema.creationJobs).set({
            status: "pending",
            stage: `刚才没成功（${error}），马上自动重试…`,
            error, updatedAt: new Date(),
          }).where(eq(schema.creationJobs.id, claimed.id));
          ctx.invalidateQueries();
          return {
            ran: true, done: null, failed: null,
            retrying: { jobId: claimed.id, name },
            active: await countActive(),
          };
        }
        await db.update(schema.creationJobs).set({
          status: "failed",
          stage: "创造没成功，档案还保存着，可以重试或恢复修改",
          error, updatedAt: new Date(),
        }).where(eq(schema.creationJobs.id, claimed.id));
        ctx.invalidateQueries();
        return {
          ran: true, done: null, retrying: null,
          failed: { jobId: claimed.id, name, error },
          active: await countActive(),
        };
      }
    },
  }),

  retryCreationJob: defineAction({
    description: "重试一个失败的创造好友任务：档案草稿原样保留，重新排队后台创造（仅空间主人可用）。",
    request: z.object({ jobId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.update(schema.creationJobs).set({
        status: "pending", attempts: 0, error: null,
        stage: "档案已保存，马上重新创造…", updatedAt: new Date(),
      }).where(and(
        eq(schema.creationJobs.id, args.jobId),
        eq(schema.creationJobs.status, "failed"),
      ));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  dismissCreationJob: defineAction({
    description: "忽略并清除一条已完成或失败的创造好友任务记录（不影响已创造的好友）（仅空间主人可用）。",
    request: z.object({ jobId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.creationJobs).where(and(
        eq(schema.creationJobs.id, args.jobId),
        inArray(schema.creationJobs.status, ["done", "failed"]),
      ));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getCreationJobPayload: defineAction({
    description: "取回一条创造好友任务保存的完整档案草稿，用于失败后恢复到创造表单继续修改（仅空间主人可用）。",
    request: z.object({ jobId: z.number().int().positive() }),
    response: z.object({ payload: createCharacterArgs }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.creationJobs)
        .where(eq(schema.creationJobs.id, args.jobId));
      if (!row) throw new Error("这条创造记录不存在了");
      return { payload: createCharacterArgs.parse(JSON.parse(row.payloadJson)) };
    },
  }),

  updateCharacterArchive: defineAction({
    description: "保存对一位现有好友档案的修改（修改档案模式）：基本信息、形象基准、设定文档、语言、好感度与关系、音色、头像/设定图、记忆摘要与重要记忆全部写回该好友并立即生效（聊天人设、朋友圈、语音音色随之更新），不新建角色、不删除聊天记录与朋友圈动态（仅空间主人、且开启「展示角色档案」时可用）。",
    request: z.object({
      characterId: z.number().int().positive(),
      // Full draft from the edit form: present fields (even empty
      // strings) replace the stored value, absent fields keep it.
      draft: draftFields,
      affection: z.number().min(0).max(999).optional(),
      relationship: relationshipShape.optional(),
      // "" = 自动分配（按新形象性格重新选音色）; absent = keep.
      voiceId: z.string().max(120).optional(),
      voiceSpeed: z.number().int().min(80).max(120).optional(),
      // null = remove the image, absent = keep current.
      avatar: z.object({
        url: z.string().min(1).max(500),
        blobKey: z.string().max(300).optional(),
      }).nullable().optional(),
      sheet: z.object({
        url: z.string().min(1).max(500),
        blobKey: z.string().max(300).optional(),
      }).nullable().optional(),
      memorySummary: z.string().max(8000).optional(),
      importantMemories: z.array(z.object({
        id: z.string().max(80).optional(),
        at: z.string().max(40).optional(),
        category: z.enum(IMPORTANT_MEMORY_CATEGORIES),
        text: z.string().max(500),
      })).max(100).optional(),
    }),
    response: z.object({
      characterId: z.number(), name: z.string(),
      affection: z.number(), relationship: relationshipShape,
      blocked: z.boolean(),
    }),
    async handler(ctx, args) {
      requireOwner(ctx);
      const s = await getSettings(ctx);
      if (s.showArchive !== 1) throw new Error("先在设置里开启「展示角色档案」");
      const db = ctx.db<typeof schema>();
      const [c] = await db.select().from(schema.characters)
        .where(eq(schema.characters.id, args.characterId));
      if (!c) throw new Error("好友不存在");
      await ensureAffection(ctx, [c]);
      const d = args.draft;
      const profile = parseProfile(c);
      const oldSeed = (profile.seed ?? {}) as Record<string, unknown>;
      let state: Record<string, unknown> = {};
      try { state = JSON.parse(c.stateJson) as Record<string, unknown>; } catch { /* keep empty */ }
      const oldLang = languageOf(c);
      const oldChatStyle = storedChatStyle(c);
      const oldVoice = storedVoice(c);

      // Present-but-empty clears a field; core identity fields may
      // not be emptied or the character becomes unplayable.
      const text = (v: string | undefined, fallback: string) =>
        v === undefined ? fallback : v.trim();
      const name = text(d.name, c.name);
      const city = text(d.city, c.city);
      const country = text(d.country, c.country) || "中国";
      const occupation = text(d.occupation, c.occupation);
      const intro = text(d.intro, c.intro);
      const appearance = text(d.appearance, c.appearance);
      if (!name) throw new Error("姓名不能为空");
      if (!city) throw new Error("城市不能为空");
      if (!occupation) throw new Error("职业不能为空");
      if (!intro) throw new Error("公开简介不能为空");
      if (!appearance) throw new Error("形象基准不能为空");
      const age = d.age ?? c.age;
      const gender = d.gender ?? (c.gender === "男" ? "男" : "女");

      const language = makeLanguageProfile(
        country, occupation, age,
        d.chineseLevel,
        d.languageBackground === undefined
          ? oldLang.background : d.languageBackground,
        d.nativeLanguage === undefined
          ? oldLang.native_language : d.nativeLanguage);
      // Saving the form confirms the shown level as owner-chosen,
      // unless the owner explicitly picked 自动 (no level sent).
      if (d.chineseLevel) language.manual = true;

      const chatMode = d.chatStyleMode ?? oldChatStyle?.mode;
      const chatDesc = text(d.chatStyleDescription,
        oldChatStyle?.description ?? "");
      let chatStyle = oldChatStyle;
      if (chatMode) {
        chatStyle = oldChatStyle && oldChatStyle.mode === chatMode
          && oldLang.chinese_level === language.chinese_level
          ? { ...oldChatStyle, description: chatDesc || oldChatStyle.description }
          : adjustChatStyleForLanguage(
            makeChatStyle(chatMode,
              chatDesc || pick(CHAT_STYLE_FALLBACK[chatMode])), language);
      }

      const setProfile = (key: string, v: string | undefined) => {
        if (v !== undefined) profile[key] = v.trim();
      };
      setProfile("background", d.background);
      setProfile("personality_detail", d.personalityDetail);
      setProfile("habits", d.habits);
      setProfile("likes", d.likes);
      setProfile("dislikes", d.dislikes);
      setProfile("speaking_style", d.speakingStyle);
      setProfile("catchphrase", d.catchphrase);
      setProfile("voice_description", d.voiceDescription);
      setProfile("relationship_to_user", d.relationshipToUser);
      if (d.introTranslationZh !== undefined) {
        profile.intro_translation_zh = d.introTranslationZh.trim() || null;
      }
      if (d.signatureTranslationZh !== undefined) {
        profile.signature_translation_zh =
          d.signatureTranslationZh.trim() || null;
      }
      profile.language = language;
      if (chatStyle) profile.chat_style = chatStyle;
      profile.seed = {
        ...oldSeed, age, gender, city, country, occupation,
        personality: text(d.personalitySeed,
          typeof oldSeed.personality === "string" ? oldSeed.personality : ""),
        rhythm: text(d.rhythm,
          typeof oldSeed.rhythm === "string" ? oldSeed.rhythm : ""),
        postStyle: text(d.postStyle,
          typeof oldSeed.postStyle === "string" ? oldSeed.postStyle : ""),
        worry: text(d.worry,
          typeof oldSeed.worry === "string" ? oldSeed.worry : ""),
        ...(chatMode ? { chatStyleMode: chatMode } : {}),
        language,
      };
      if (d.currentState !== undefined) state.current_state = d.currentState.trim();
      if (d.recentPlan !== undefined) state.recent_plan = d.recentPlan.trim();

      if (args.importantMemories !== undefined) {
        const before = importantMemoriesOf(profile);
        const seenIds = new Set<string>();
        const next: ImportantMemory[] = [];
        for (const m of args.importantMemories) {
          const memoryText = m.text.trim();
          if (!memoryText) continue;
          let id = m.id?.trim() ?? "";
          if (!id || seenIds.has(id)) {
            id = `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
          }
          seenIds.add(id);
          next.push({
            id,
            at: m.at && !Number.isNaN(Date.parse(m.at))
              ? new Date(m.at).toISOString() : new Date().toISOString(),
            category: m.category, text: memoryText,
          });
        }
        if (next.length > IMPORTANT_MEMORY_CAP) {
          throw new Error(`重要记忆最多 ${IMPORTANT_MEMORY_CAP} 条，先删掉一些再保存`);
        }
        const removed = before.filter((m) => !seenIds.has(m.id));
        if (removed.length > 0) logMemoryDeletions(profile, removed, "character");
        profile.important_memories = next.sort((a, b) => a.at.localeCompare(b.at));
      }

      // Voice: a picked voice sticks as manual; "" reassigns by the
      // new persona after the main write; absent keeps current —
      // unless gender changed under a mismatched voice.
      let reassignVoice = false;
      if (args.voiceId) {
        const entry = VOICE_CATALOG.find((v) => v.id === args.voiceId);
        if (!entry) throw new Error("这个音色不在音色库里");
        if (entry.gender !== gender) {
          throw new Error(`「${entry.name}」是${entry.gender}声音色，不能给${name}用，换个性别对应的音色或选自动分配`);
        }
        const all = await db.select().from(schema.characters);
        const coHolders = all.filter(
          (x) => x.id !== c.id && storedVoice(x)?.voice_id === entry.id);
        const speed = args.voiceSpeed ?? oldVoice?.speed ?? 100;
        profile.voice = {
          voice_id: entry.id, voice_name: entry.name,
          description: text(d.voiceDescription, "") || entry.desc,
          speed, manual: true, changed_at: new Date().toISOString(),
          ...(coHolders.length > 0 ? {
            shared_note: `这是主人在档案里手动选定的音色「${entry.name}」，与另外 ${coHolders.length} 位好友（${coHolders.map((x) => x.name).join("、")}）相同；语速保持手动设定（本人 ${speed}，同音色好友 ${coHolders.map((x) => storedVoice(x)?.speed ?? 100).join("/")}）。`,
          } : {}),
        } satisfies VoiceProfile;
      } else if (args.voiceId === "") {
        reassignVoice = true;
        delete profile.voice;
      } else if (oldVoice) {
        const entry = VOICE_CATALOG.find((v) => v.id === oldVoice.voice_id);
        if (!entry || entry.gender !== gender) {
          reassignVoice = true;
          delete profile.voice;
        }
      } else {
        reassignVoice = true;
      }

      const patch: Partial<typeof schema.characters.$inferInsert> = {
        name, age, gender, city, country, occupation, intro, appearance,
        signature: text(d.signature, c.signature),
        tagsJson: d.tags !== undefined
          ? JSON.stringify(d.tags.map((t) => t.trim()).filter(Boolean).slice(0, 8))
          : c.tagsJson,
        profileJson: JSON.stringify(profile),
        stateJson: JSON.stringify(state),
        // Persona changed: a reply still being typed / scheduled
        // under the old setting is dropped below, and the next
        // live moment is resampled from the new rhythm/style.
        pendingPlanJson: null,
        replyDueAt: null,
        replyAwayReason: null,
        momentLockToken: null,
        momentLockAt: null,
      };
      if (args.avatar !== undefined) {
        patch.avatarUrl = args.avatar?.url ?? null;
        patch.avatarBlobKey = args.avatar?.blobKey?.trim() || null;
      }
      if (args.sheet !== undefined) {
        patch.sheetUrl = args.sheet?.url ?? null;
        patch.sheetBlobKey = args.sheet?.blobKey?.trim() || null;
        if (args.sheet) {
          profile.character_sheet = {
            blob_key: patch.sheetBlobKey, url: patch.sheetUrl,
            created_at: new Date().toISOString(),
          };
        } else {
          delete profile.character_sheet;
        }
        patch.profileJson = JSON.stringify(profile);
      }
      if (args.memorySummary !== undefined) {
        patch.memorySummary = args.memorySummary.trim();
      }
      await discardUndelivered(ctx, c.id);
      await db.update(schema.characters).set(patch)
        .where(eq(schema.characters.id, c.id));
      Object.assign(c, patch);

      if (reassignVoice) {
        const all = await db.select().from(schema.characters);
        await assignVoiceProfile(ctx, c, all);
      }
      // Reschedule live moments from the new posting profile.
      await setNextMoment(ctx, c, sampleNextDue(c, Date.now()));

      let affection = c.affection ?? 5;
      let relationship = c.relationship;
      let blocked = c.blocked === 1;
      const nextAffection = args.affection !== undefined
        ? clampAffection(args.affection) : affection;
      const nextRelationship = args.relationship ?? relationship;
      if (nextAffection !== affection || nextRelationship !== relationship) {
        const result = await applyAffectionChange(ctx, c, {
          setValue: nextAffection,
          relationshipOverride: nextRelationship,
          reason: `主人在修改档案时调整：好感度 ${affection} → ${nextAffection}，关系设为${RELATIONSHIP_LABEL[nextRelationship]}${nextAffection <= 0 ? "（触发拉黑）" : blocked ? "（解除拉黑）" : ""}`,
        });
        affection = result.value;
        relationship = result.relationship;
        blocked = result.blocked;
      }
      ctx.invalidateQueries();
      return {
        characterId: c.id, name, affection, relationship, blocked,
      };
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
        // Relationship doc: fill the default for the current
        // relationship when empty / still the stranger text under a
        // confirmed relationship （主仆/情侣…); never overwrite
        // owner-written archive wording.
        const relDoc = typeof profile.relationship_to_user === "string"
          ? profile.relationship_to_user.trim() : "";
        if (!relDoc || (c.relationship !== "stranger"
          && relDoc === STRANGER_RELATIONSHIP)) {
          profile.relationship_to_user =
            RELATIONSHIP_DEFAULT_TEXT[c.relationship];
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
                    `${photoStyleFor(ph.kind === "自拍" ? "selfie" : "scene", characterPhotoTier(c), ph.scene, "chat")}${ph.kind === "自拍" ? `人物自拍，主角是${c.age}岁${c.gender}性，${appearanceLock(c)}` : `画面里不要出现${c.name}本人，这是TA拍下的场景，地点氛围符合${c.city}。`}场景：${ph.scene}。这是${c.name}在聊天里发给朋友的照片，按TA平时的拍照习惯拍。`,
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
      await db.delete(schema.sharedMemories);
      await db.delete(schema.applications);
      await db.delete(schema.cards);
      await db.delete(schema.characters);
      await db.update(schema.settings)
        .set({
          bootstrapped: 0, lastVisitAt: null, proactive: 2, lastProactiveAt: null,
          foreignFriends: 1, recommendGender: "", manualAffection: 0, showArchive: 1,
          friendBatchSize: 10,
        })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

function safeParse(json: string): unknown {
  try { return JSON.parse(json) as unknown; } catch { return null; }
}

/** When a friend application resolves. Sampled identically for
    accept and reject from the person's rhythm, so the wait itself
    never leaks the outcome: awake people answer in half a minute
    to a few minutes, asleep people take longer (capped so the user
    is not left hanging all night). */
function applicationResolveAt(card: typeof schema.cards.$inferSelect): Date {
  let rhythm = "";
  try {
    rhythm = (JSON.parse(card.skeletonJson) as { seed?: { rhythm?: string } })
      .seed?.rhythm ?? "";
  } catch { /* default window */ }
  const [start, end] = rhythmWindow(rhythm);
  const offset = COUNTRY_UTC_OFFSET[card.country] ?? 8;
  const local = new Date(Date.now() + offset * 3600_000);
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
  const norm = hour < start && end > 24 ? hour + 24 : hour;
  const asleep = norm < start || norm >= end;
  // Log-uniform 30s-4min awake; asleep stretches toward waking,
  // capped at 12 minutes.
  let delayMs = Math.exp(Math.log(30_000) + Math.random() * (Math.log(240_000) - Math.log(30_000)));
  if (asleep) {
    const waitH = norm < start ? start - norm : 24 - norm + start;
    delayMs += Math.min(waitH * 3600_000, 8 * 60_000) * (0.5 + Math.random() * 0.5);
  }
  return new Date(Date.now() + Math.min(delayMs, 12 * 60_000));
}

/** Generate the full profile for an accepted application during its
    pending wait. The character stays hidden until the application
    flips to accepted at resolveAt (or immediately if generation
    finished after the wait already elapsed). */
async function generateAccept(
  ctx: Ctx,
  app: typeof schema.applications.$inferSelect,
  card: typeof schema.cards.$inferSelect,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  // Claim so overlapping processApplications calls (two tabs) do not
  // generate the same person twice; a stale claim can be retaken.
  const claimed = await db.update(schema.applications)
    .set({ generatingAt: new Date() })
    .where(and(
      eq(schema.applications.id, app.id),
      eq(schema.applications.status, "pending"),
      isNull(schema.applications.characterId),
      or(
        isNull(schema.applications.generatingAt),
        lt(schema.applications.generatingAt, new Date(Date.now() - 5 * 60_000)),
      ),
    ))
    .returning();
  if (claimed.length === 0) return false;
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
        language: makeLanguageProfile(card.country, card.occupation, card.age),
      };
    }
    if (!seed.chatStyleMode) {
      seed.chatStyleMode = sampleChatStyleMode(seed.personality ?? "", seed.occupation, seed.age);
    }
    if (!seed.language) {
      seed.language = makeLanguageProfile(seed.country, seed.occupation, seed.age);
    }
    const people = await generateProfiles(ctx, [seed], "2-3");
    const p = people[0];
    if (!p) throw new Error("资料生成为空");
    // keep the card's public identity so the person matches the card the user picked
    p.name = card.name;
    p.intro = card.intro;
    try {
      const sk = JSON.parse(card.skeletonJson) as {
        intro_translation_zh?: string | null;
      };
      if (sk.intro_translation_zh?.trim()) {
        p.intro_translation_zh = sk.intro_translation_zh;
      }
    } catch { /* no card translation */ }
    p.appearance = card.appearance || p.appearance;
    // The card photo is a daily lifestyle snapshot; the avatar is a
    // separate picked-best photo by the avatar standard. Generate it
    // during the pending wait; on failure fall back to the card photo
    // so acceptance never breaks over an image.
    let avatarUrl = card.photoUrl;
    let avatarBlobKey = card.photoBlobKey;
    try {
      const media = await ctx.tool.generate_media(
        avatarPromptFor(
          `${seed.personality ?? ""} ${seed.postStyle ?? ""} ${seed.occupation}`,
          `${seed.age}岁${seed.gender}性，住在${seed.city}，职业${seed.occupation}`,
          `形象基准（必须严格一致）：${p.appearance}。脸型、五官、发型发色与头发长度基本不变。`,
          seed.city),
        { orientation: "portrait" });
      avatarUrl = media.url;
      avatarBlobKey = media.blobKey;
    } catch { /* keep the card photo as avatar */ }
    const character = await insertCharacter(ctx, seed, p, avatarUrl, avatarBlobKey);
    const due = app.resolveAt.getTime() <= Date.now();
    await db.update(schema.applications).set({
      characterId: character.id, error: null, generatingAt: null,
      ...(due ? { status: "accepted" as const, resolvedAt: new Date() } : {}),
    }).where(eq(schema.applications.id, app.id));
    await db.update(schema.cards).set({ status: "consumed" }).where(eq(schema.cards.id, card.id));
    ctx.invalidateQueries();
    return true;
  } catch (e) {
    const message = e instanceof Error ? e.message : "生成失败";
    await db.update(schema.applications)
      .set({ status: "failed", error: message, generatingAt: null })
      .where(eq(schema.applications.id, app.id));
    ctx.invalidateQueries();
    return true;
  }
}
