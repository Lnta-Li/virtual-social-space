import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, fileToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  BookHeart, Camera, ChevronDown, ChevronLeft, ChevronRight, Clapperboard, Coffee, Download, Eraser, Heart,
  ImagePlus, MapPin, MessageCircle, NotebookPen, RotateCcw, Send, Settings as SettingsIcon,
  Sparkles, Stamp, ThumbsDown, Trash2, UserPlus, Users, X, ZoomIn, ZoomOut,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Home = ApiResponse<typeof api, "getHome">;
type Friend = Home["friends"][number];
type Moment = Home["moments"][number];
type Card = Home["pool"][number];
type Application = Home["applications"][number];

const TAPE = ["washi-pink", "washi-mint", "washi-lemon", "washi-sky"] as const;
const AVATAR_BG = ["#f4b8c8", "#b7d8b0", "#f2d98c", "#a9cbdd", "#e5c6e8", "#f6c39a"];

function tape(seed: number) { return TAPE[Math.abs(seed) % TAPE.length]; }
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

/** Top/bottom gradient fades for whole-page scrolling. */
function PageScrollFades() {
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const updateRef = useRef<() => void>(() => undefined);
  useEffect(() => { updateRef.current(); });
  useEffect(() => {
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const y = window.scrollY;
      setEdges((prev) => {
        const next = { top: y > 8, bottom: max > 8 && y < max - 8 };
        return prev.top === next.top && prev.bottom === next.bottom ? prev : next;
      });
    };
    updateRef.current = update;
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const ro = new ResizeObserver(update);
    ro.observe(document.body);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      ro.disconnect();
    };
  }, []);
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
  /** data-lightbox-anchor value of this photo in the page underneath,
      so closing/stepping can scroll back to exactly this photo. */
  anchor?: string;
};

const LightboxContext = createContext<{
  open: (items: LightboxItem[], index: number, onLocate?: (item: LightboxItem) => void) => void;
}>({ open: () => undefined });
function useLightbox() { return useContext(LightboxContext); }

function LightboxProvider({ children }: { children: ReactNode }) {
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
    locateRef.current = onLocate ?? null;
    setState({ items, index: Math.max(0, Math.min(items.length - 1, index)) });
  }, []);
  const close = useCallback(() => {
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
        <LightboxOverlay items={state.items} index={state.index} onClose={close} onStep={step} />
      )}
    </LightboxContext.Provider>
  );
}

function LightboxOverlay({ items, index, onClose, onStep }: {
  items: LightboxItem[]; index: number; onClose: () => void; onStep: (dir: 1 | -1) => void;
}) {
  const item = items[index] ?? items[0]!;
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number; startY: number; baseX: number; baseY: number;
    pinchDist: number; pinchScale: number; moved: number;
  } | null>(null);

  // Reset zoom/pan and load state whenever the shown photo changes.
  useEffect(() => {
    setScale(1); setOffset({ x: 0, y: 0 }); setLoaded(false); setFailed(false);
    pointers.current.clear(); gesture.current = null;
  }, [item.src]);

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

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    if (pts.length === 2) {
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      gesture.current = {
        startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y,
        pinchDist: Math.hypot(a.x - b.x, a.y - b.y), pinchScale: scale, moved: 99,
      };
    } else if (pts.length === 1) {
      gesture.current = {
        startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y,
        pinchDist: 0, pinchScale: scale, moved: 0,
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
      applyScale(g.pinchScale * (dist / g.pinchDist));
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
  return (
    <div role="dialog" aria-modal="true" aria-label={`大图预览：${item.alt}`}
      className="lightbox-in fixed inset-0 z-[80] bg-black text-white flex flex-col">
      <div className="flex items-center gap-2 px-4 pt-safe">
        <span className="font-hand text-base pt-3 truncate flex-1">{item.caption ?? item.alt}</span>
        {items.length > 1 && (
          <span className="pt-3 text-sm text-white/70 shrink-0">{index + 1} / {items.length}</span>
        )}
        <button ref={closeRef} type="button" aria-label="关闭大图" onClick={onClose}
          className={`${navBtn} mt-3`}><X size={20} /></button>
      </div>

      <div ref={stageRef}
        className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden"
        style={{ touchAction: "none", cursor: scale > 1.01 ? "grab" : "zoom-in" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => applyScale(scale > 1.01 ? 1 : 2.5)}
        onWheel={(e) => applyScale(scale * (e.deltaY < 0 ? 1.15 : 0.87))}>
        {!loaded && !failed && (
          <p className="absolute font-hand text-lg text-white/80 pointer-events-none">照片加载中…</p>
        )}
        {failed ? (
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
            className="max-w-full max-h-full object-contain select-none"
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
              opacity: loaded ? 1 : 0,
              transition: pointers.current.size > 0 ? "none" : "transform .22s ease, opacity .2s ease",
            }} />
        )}
        {items.length > 1 && (
          <>
            <button type="button" aria-label="上一张照片" onClick={() => onStep(-1)}
              className={`${navBtn} absolute left-3 top-1/2 -translate-y-1/2`}><ChevronLeft size={22} /></button>
            <button type="button" aria-label="下一张照片" onClick={() => onStep(1)}
              className={`${navBtn} absolute right-3 top-1/2 -translate-y-1/2`}><ChevronRight size={22} /></button>
          </>
        )}
      </div>

      <div className="flex items-center justify-center gap-3 px-4 pb-safe">
        <div className="flex items-center gap-3 pb-4">
          <button type="button" aria-label="缩小照片" onClick={() => applyScale(scale / 1.4)}
            disabled={scale <= 1.01} className={navBtn}><ZoomOut size={19} /></button>
          <span className="text-sm text-white/80 w-14 text-center">{Math.round(scale * 100)}%</span>
          <button type="button" aria-label="放大照片" onClick={() => applyScale(scale * 1.4)}
            disabled={scale >= 3.99} className={navBtn}><ZoomIn size={19} /></button>
          <span className="hidden sm:inline text-xs text-white/55 ml-2">
            双击或双指捏合缩放{items.length > 1 ? " · 左右滑动翻照片" : ""} · 点空白处关闭
          </span>
        </div>
      </div>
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

/* ---------------- moment card ---------------- */

function MomentCard({ moment, friend, onProfile, nickname, gallery, focusNonce, highlightNonce, onFocusConsumed, onHighlightConsumed }: {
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
}) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  const [commentText, setCommentText] = useState("");
  const [showComments, setShowComments] = useState(moment.comments.length > 0);
  const [notice, setNotice] = useState("");
  const [justSent, setJustSent] = useState<string | null>(null);
  const articleRef = useRef<HTMLElement>(null);
  const markRead = useMutation({
    mutationFn: () => api.markCommentRepliesRead({ momentId: moment.id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
    onError: () => undefined,
  });
  const viewReplies = () => {
    setShowComments(true);
    if (moment.unreadReplies > 0) markRead.mutate();
  };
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
  const like = useMutation({
    mutationFn: () => api.toggleLike({ momentId: moment.id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
    onError: () => setNotice("点赞没成功，再试一次"),
  });
  const comment = useMutation({
    // The comment posts immediately; any reply comes later, async.
    mutationFn: (text: string) => api.commentMoment({ momentId: moment.id, text }),
    onMutate: (text) => { setJustSent(text); setShowComments(true); },
    onSuccess: async () => {
      setCommentText("");
      await queryClient.invalidateQueries({ queryKey: ["home"] });
      setJustSent(null);
    },
    onError: () => { setJustSent(null); setNotice("评论没发出去，内容还在输入框里"); },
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
          </div>
        </div>
        <span className="font-latin text-lg text-[var(--dim)] rotate-3 select-none">
          {new Date(moment.createdAt).getMonth() + 1}/{new Date(moment.createdAt).getDate()}
        </span>
      </div>

      <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-wrap">{moment.text}</p>

      {moment.photoUrl ? (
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
          onClick={() => like.mutate()} disabled={like.isPending}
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
        {notice && <span role="status" className="text-xs text-[var(--stamp)]">{notice}</span>}
      </div>

      {showComments && (
        <div className="mt-3 space-y-2">
          {moment.comments.map((c) => (
            <div key={c.id} className="flex gap-2 text-sm leading-relaxed items-baseline">
              <span className="font-hand shrink-0" style={{ color: c.author === "user" ? "var(--sky)" : "var(--accent-deep)" }}>
                {c.author === "user" ? nickname : friend.name}：
              </span>
              <span className="min-w-0">{c.text}</span>
              {c.author === "character" && !c.isRead && (
                <span className="sticker shrink-0 bg-[var(--stamp)] text-white font-hand !py-0">新回复</span>
              )}
            </div>
          ))}
          {justSent && !moment.comments.some((c) => c.author === "user" && c.text === justSent) && (
            <div className="flex gap-2 text-sm leading-relaxed">
              <span className="font-hand shrink-0" style={{ color: "var(--sky)" }}>{nickname}：</span>
              <span className="min-w-0">{justSent}</span>
            </div>
          )}
          <form className="flex gap-2 pt-1" onSubmit={(e) => {
            e.preventDefault();
            if (!commentText.trim()) { setNotice("先写点什么再发吧"); return; }
            setNotice("");
            comment.mutate(commentText.trim());
          }}>
            <input {...FIELDS.commentMoment.text} aria-label={`评论${friend.name}的动态`}
              value={commentText} onChange={(e) => setCommentText(e.target.value)}
              placeholder={`跟${friend.name}说点什么…`}
              className="flex-1 min-w-0 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--paper)] px-4 py-1.5 text-sm outline-none focus:border-[var(--accent)]" />
            <button type="submit" aria-label="发送评论" disabled={comment.isPending}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-4 py-1 text-sm inline-flex items-center gap-1">
              <Send size={14} />发送
            </button>
          </form>
        </div>
      )}
    </article>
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
                    [{ id: a.id, src: a.photoUrl!, alt: `${a.name}的照片`, caption: `${a.name} · ${a.city}`, anchor: `application-${a.id}` }], 0)}>
                  <img src={a.photoUrl} alt={`${a.name}的照片`} className="w-11 h-11 rounded-full object-cover border-2 border-[var(--surface)] shadow" />
                </button>
              )
              : <div className="w-11 h-11 rounded-full flex items-center justify-center font-hand text-[#5b4632]" style={{ background: AVATAR_BG[a.id % AVATAR_BG.length] }}>{a.name.slice(0, 1)}</div>}
            <div className="flex-1 min-w-0">
              <div className="font-hand">{a.name} <span className="text-xs text-[var(--dim)] font-sans">{a.city}</span></div>
              <div className="text-xs text-[var(--dim)]">
                {a.status === "pending" && "已申请好友，待对方通过…对方可能在忙，等等看"}
                {a.status === "accepted" && "对方通过了你的好友申请，去打个招呼吧"}
                {a.status === "rejected" && "对方婉拒了这次申请，缘分未到，看看其他人吧"}
                {a.status === "failed" && "申请送达时出了点小状况"}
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

function DeckPage({ home, onClose, toast, onChat }: { home: Home; onClose: () => void; toast: (msg: string) => void; onChat: (id: number) => void }) {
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
    if (dir === 1 && viewed.size >= pool.length && safeIndex === pool.length - 1) {
      toast(`${home.settings.nickname}，这一叠都翻完啦，新卡片还在路上，稍等一会儿再来翻吧`);
    }
    setIndex((i) => i + dir);
  };

  const apply = useMutation({
    mutationFn: (cardId: number) => api.applyFriend({ cardId }),
    onMutate: (cardId) => setApplyingIds((prev) => new Set(prev).add(cardId)),
    onSuccess: (res, cardId) => {
      const card = pool.find((c) => c.id === cardId);
      if (res.status === "accepted") toast(`${card?.name ?? "对方"} 通过了你的好友申请！`);
      else if (res.status === "failed") toast("申请送达时出了点小状况，可以在申请小纸条里重试");
      else toast(`已向${card?.name ?? "对方"}申请好友，待对方通过…`);
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (_e, cardId) => {
      toast("申请没发出去，再试一次");
      setApplyingIds((prev) => { const n = new Set(prev); n.delete(cardId); return n; });
    },
  });


  const dislike = useMutation({
    mutationFn: (cardId: number) => api.dislikeCard({ cardId }),
    onMutate: (cardId) => setDislikingIds((prev) => new Set(prev).add(cardId)),
    onSuccess: (_res, cardId) => {
      const card = pool.find((c) => c.id === cardId);
      toast(`已把${card?.name ?? "这张卡片"}移走并归档，新卡片资料和生活照齐全后会自动补进来`);
      // Index stays put: the next card slides into this slot, and the
      // header/footer counts re-render from the refreshed pool.
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (_e, cardId) => {
      toast("没移走，再试一次");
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
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const stack = [0, 1, 2, 3].map((off) => pool[(safeIndex + off) % Math.max(1, pool.length)]).filter(Boolean) as Card[];

  return (
    <div className="page-in">
      <div className="flex items-center gap-2 pt-4 px-1">
        <button type="button" aria-label="返回" onClick={onClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center"><ChevronLeft size={20} /></button>
        <div className="flex-1">
          <h1 className="font-hand text-2xl leading-none">添加好友</h1>
          <p className="text-xs text-[var(--dim)] mt-1">左右滑动翻卡片，点照片看大图，遇见合眼缘的人就申请吧 · 已备好 {home.poolPhotoReady}/{pool.length} 张生活照{home.poolPreparing > 0 ? ` · ${home.poolPreparing} 张新卡片准备中` : ""}</p>
        </div>
        <span className="sticker bg-[var(--mustard)] text-[#4a3808] font-hand rotate-3">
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
                      <div className="text-sm opacity-95 mt-1">{card.occupation}</div>
                    </div>
                  </div>
                  <div className="p-4 relative">
                    {/* Tape lives on the paper text area, never on the photo. */}
                    <Washi seed={card.id} className="bottom-2.5 right-3" rotate={-4} />
                    <p className="text-[15px] leading-relaxed line-clamp-3 min-h-[66px]">{card.intro}</p>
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
            <button type="button" aria-label="上一张" onClick={() => cycle(-1)}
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
            <button type="button" aria-label="下一张" onClick={() => cycle(1)}
              className="btn-hand bg-[var(--surface)] w-11 h-11 shrink-0 flex items-center justify-center"><ChevronRight size={22} /></button>
          </div>
          <p className="text-center text-xs text-[var(--dim)] mt-3">
            第 {safeIndex + 1} / {pool.length} 张 · 可以同时申请多个人{home.poolPreparing > 0 ? ` · ${home.poolPreparing} 张新卡片准备中，齐全后自动补进来` : " · 对方可能需要一点时间考虑"}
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

function ChatPage({ friend, onClose, onOpenProfile, restore, onRestored }: {
  friend: Friend;
  onClose: () => void;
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
  const [pendingMedia, setPendingMedia] = useState<Array<{ id: number; previewUrl: string; mediaType: "image" | "video"; baseline: number; seq: number }>>([]);
  const [sendsInFlight, setSendsInFlight] = useState(0);
  const sendsInFlightRef = useRef(0);
  const [notice, setNotice] = useState("");
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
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
    queryFn: () => api.getChat({ characterId: friend.id }),
    // Poll while the friend is typing / bubbles are landing one by
    // one, while our own sends are in flight, or while a video is
    // still being generated.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.typing || sendsInFlightRef.current > 0) return 750;
      if (data?.messages.some((m) => m.mediaStatus === "pending")) return 4000;
      return false;
    },
  });
  const messages = chat.data?.messages ?? [];
  if (initialMaxIdRef.current === null && chat.data) {
    initialMaxIdRef.current = messages.reduce((max, m) => Math.max(max, m.id), 0);
  }
  const friendTyping = sendsInFlight > 0 || (chat.data?.typing ?? false);
  const trackSend = async (run: () => Promise<void>) => {
    sendsInFlightRef.current += 1;
    setSendsInFlight(sendsInFlightRef.current);
    try {
      await run();
    } finally {
      sendsInFlightRef.current -= 1;
      setSendsInFlight(sendsInFlightRef.current);
      queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    }
  };
  const submitText = (t: string, clearDraft = true) => {
    const trimmed = t.trim();
    if (!trimmed) { setNotice("先写点什么吧"); return; }
    setNotice("");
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
        if (result.failed) setNotice(`${friend.name}好像没收到，再发一条试试`);
      } catch {
        setNotice("消息没发出去，检查一下再重发");
        await queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      } finally {
        setPendingMine((prev) => prev.filter((p) => p.id !== pendingId));
      }
    });
  };
  const onPickFile = async (file: File | undefined) => {
    if (!file) return;
    const mediaType = file.type.startsWith("video/") ? "video" as const : "image" as const;
    const previewUrl = URL.createObjectURL(file);
    const pendingId = Date.now() + Math.random();
    const baseline = messages.filter((m) => m.role === "user" && m.mediaType === mediaType).length;
    setPendingMedia((prev) => [...prev, {
      id: pendingId, previewUrl, mediaType, baseline,
      seq: prev.filter((p) => p.mediaType === mediaType).length,
    }]);
    setNotice("");
    nearBottomRef.current = true;
    await trackSend(async () => {
      try {
        const prepared = await prepareMediaFile(file);
        const caption = text.trim();
        if (caption) setText("");
        await api.sendUserMedia({ characterId: friend.id, ...prepared, caption: caption || undefined });
        await queryClient.invalidateQueries({ queryKey: ["chat", friend.id] });
      } catch (e) {
        setNotice(e instanceof Error && /太大|格式|打不开|只能/.test(e.message)
          ? e.message : "没发出去，检查一下再试一次");
      } finally {
        setPendingMedia((prev) => prev.filter((p) => p.id !== pendingId));
        URL.revokeObjectURL(previewUrl);
      }
    });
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
      nearBottomRef.current = near;
      if (near) setHasNewBelow(false);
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
    prevCountsRef.current = { messages: messages.length, pending: pendingMine.length + pendingMedia.length };
    if (nearBottomRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else if (grew) {
      setHasNewBelow(true);
    }
  }, [messages.length, pendingMine.length, pendingMedia.length, friendTyping,
    messages.map((m) => m.mediaStatus).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    nearBottomRef.current = true;
    setHasNewBelow(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  const chatGallery: LightboxItem[] = messages
    .filter((m) => m.mediaType === "image" && m.mediaUrl)
    .map((m) => ({
      id: m.id, src: m.mediaUrl!,
      alt: m.role === "user" ? "我发的照片" : `${friend.name}发的照片`,
      caption: m.text || m.mediaDesc || (m.role === "user" ? "我发的照片" : `${friend.name}发的照片`),
      anchor: `message-${m.id}`,
    }));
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
    <div className="page-in relative flex flex-col" style={{ height: "calc(100dvh - 120px)" }}>
      <div className="flex items-center gap-3 pt-4 px-1 pb-3">
        <button type="button" aria-label="返回" onClick={onClose}
          className="btn-hand bg-[var(--surface)] w-10 h-10 flex items-center justify-center shrink-0"><ChevronLeft size={20} /></button>
        {avatarButton(44)}
        <div className="min-w-0 flex-1">
          <div className="font-hand text-xl leading-tight truncate">{friend.name}</div>
          <div className="text-xs text-[var(--dim)] truncate">{friend.city} · {friend.occupation} · {friend.signature}</div>
        </div>
        <span className="sticker bg-[var(--surface2)] font-hand rotate-2 shrink-0">{friend.age}岁</span>
      </div>
      <div className="stitch" />

      <ScrollFade axis="y" fade={false} ref={scrollRef} className="flex-1 min-h-0"
        innerClassName="chat-scroll h-full py-4 px-1 space-y-3">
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
                <button key={opener} type="button"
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
          // max width. A % max-width inside a shrink-to-fit parent
          // would collapse the bubble to a narrow vertical strip.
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
                  {m.mediaType === "image" && m.mediaStatus === "ready" && m.mediaUrl && (
                    <button type="button" aria-label={mine ? "查看我发的照片大图" : `查看${friend.name}发的照片大图`}
                      data-lightbox-anchor={`message-${m.id}`}
                      className="relative block cursor-zoom-in"
                      onClick={() => lightbox.open(chatGallery, Math.max(0, chatGallery.findIndex((g) => g.id === m.id)))}>
                      <img src={m.mediaUrl} alt={m.mediaDesc || (mine ? "我发的照片" : `${friend.name}发的照片`)}
                        loading="lazy"
                        className="w-[240px] max-w-[68vw] max-h-[320px] object-cover rounded-2xl border-2 border-[var(--surface)] shadow-md" />
                      <ZoomBadge />
                    </button>
                  )}
                  {m.mediaType === "video" && m.mediaStatus === "ready" && m.mediaUrl && (
                    <video src={m.mediaUrl} poster={m.mediaPosterUrl ?? undefined}
                      controls playsInline preload="metadata"
                      aria-label={mine ? "我发的视频" : `${friend.name}发的视频`}
                      className="w-[260px] max-w-[68vw] max-h-[380px] rounded-2xl border-2 border-[var(--surface)] bg-black shadow-md" />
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
                  {m.text && <div className={bubble}>{m.text}</div>}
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
          <div key={`pending-media-${p.id}`} className="flex items-end gap-2 flex-row-reverse">
            <div className="relative opacity-80">
              {p.mediaType === "video"
                ? <video src={p.previewUrl} muted playsInline preload="metadata"
                    className="w-[260px] max-w-[68vw] max-h-[380px] rounded-2xl border-2 border-[var(--surface)] bg-black shadow-md" />
                : <img src={p.previewUrl} alt="正在发送的照片"
                    className="w-[240px] max-w-[68vw] max-h-[320px] object-cover rounded-2xl border-2 border-[var(--surface)] shadow-md" />}
              <span className="absolute bottom-2 left-2 sticker bg-black/55 text-white font-hand">发送中…</span>
            </div>
          </div>
        ))}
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
          className="btn-hand absolute bottom-24 right-4 z-20 bg-[var(--surface)] px-4 py-1.5 text-sm shadow-lg">
          有新消息 ↓
        </button>
      )}

      {notice && <p role="status" className="text-sm text-[var(--stamp)] px-2 pb-1">{notice}</p>}
      <form className="flex gap-2 pb-2" onSubmit={(e) => {
        e.preventDefault();
        submitText(text);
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
        <input {...FIELDS.sendChat.text} aria-label={`给${friend.name}发消息`}
          value={text} onChange={(e) => setText(e.target.value)}
          placeholder={`和${friend.name}聊点什么…`}
          className="flex-1 min-w-0 rounded-full border-2 border-dashed border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 outline-none focus:border-[var(--accent)]" />
        <button type="submit" aria-label="发送消息"
          className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-5 py-2 inline-flex items-center gap-1.5 shrink-0">
          <Send size={16} />发送
        </button>
      </form>
    </div>
  );
}

/* ---------------- profile ---------------- */

function ProfilePage({ home, friend, onClose, onChat, toast }: {
  home: Home; friend: Friend; onClose: () => void; onChat: (id: number) => void; toast: (m: string) => void;
}) {
  const lightbox = useLightbox();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const del = useMutation({
    mutationFn: () => api.deleteFriend({ characterId: friend.id }),
    onSuccess: () => {
      toast(`已删除好友${friend.name}`);
      queryClient.invalidateQueries({ queryKey: ["home"] });
      onClose();
    },
    onError: () => toast("删除没成功，再试一次"),
  });
  const myMoments = home.moments.filter((m) => m.characterId === friend.id);
  return (
    <div className="page-in">
      <div className="flex items-center gap-2 pt-4 px-1">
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
                  [{ id: friend.id, src: friend.avatarUrl!, alt: `${friend.name}的生活照`, caption: `${friend.name} · ${friend.city}`, anchor: `friend-photo-${friend.id}` }], 0)}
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
          <span className="stamp absolute -right-7 bottom-8 text-sm bg-[var(--surface)]/70">好友</span>
        </div>
        <h2 className="font-hand text-3xl mt-4">{friend.name}
          <span className="text-base text-[var(--dim)] ml-2 font-sans">{friend.age}岁 · {friend.gender}</span>
        </h2>
        <p className="text-sm text-[var(--dim)] mt-1 inline-flex items-center gap-1 justify-center">
          <MapPin size={13} className="text-[var(--stamp)]" />
          {friend.country === "中国" ? friend.city : `${friend.country} · ${friend.city}`} · {friend.occupation}
        </p>
        {friend.signature && <p className="font-hand text-lg mt-2 text-[var(--accent-deep)]">「{friend.signature}」</p>}
        <p className="text-[15px] leading-relaxed mt-3 max-w-md mx-auto">{friend.intro}</p>
        <div className="flex flex-wrap justify-center gap-1.5 mt-3">
          {friend.tags.map((t, i) => (
            <span key={t} className="sticker text-[#5b4632]"
              style={{ background: AVATAR_BG[(friend.id + i) % AVATAR_BG.length], transform: `rotate(${i % 2 ? 1.5 : -1.5}deg)` }}>#{t}</span>
          ))}
        </div>
        <div className="flex justify-center gap-3 mt-5">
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
        </div>
      </section>

      <h2 className="font-hand text-xl mt-7 mb-3 px-1 flex items-center gap-2">
        <NotebookPen size={19} className="text-[var(--matcha)]" />{friend.name}的朋友圈
      </h2>
      {myMoments.length === 0 ? (
        <p className="paper-card p-6 text-center text-sm text-[var(--dim)] font-hand">TA 最近没发动态，可能在忙自己的生活</p>
      ) : (
        <div className="space-y-5">
          {myMoments.map((m) => (
            <MomentCard key={m.id} moment={m} friend={friend} onProfile={() => undefined} nickname={home.settings.nickname}
              gallery={myMoments.filter((x) => x.photoUrl).map((x) => ({
                id: x.id, src: x.photoUrl!, alt: `${friend.name}分享的照片`,
                caption: `${friend.name} · ${x.location || friend.city}`,
                anchor: `moment-${x.id}`,
              }))} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- settings ---------------- */

function Toggle({ label, desc, value, onChange }: {
  label: string; desc: string; value: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 py-3.5">
      <div className="flex-1 min-w-0">
        <div className="font-hand text-lg leading-tight">{label}</div>
        <div className="text-sm text-[var(--dim)] mt-0.5 leading-relaxed">{desc}</div>
      </div>
      <button type="button" role="switch" aria-checked={value} aria-label={label}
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
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { setNickname(home.settings.nickname); }, [home.settings.nickname]);

  const update = useMutation({
    mutationFn: (args: { foreignFriends?: boolean; proactive?: boolean; nickname?: string }) => api.updateSettings(args),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
    onError: () => toast("设置没保存成功，再试一次"),
  });
  const clearArchive = useMutation({
    mutationFn: () => api.clearArchive({}),
    onSuccess: (r) => toast(r.cleared ? `已清理 ${r.cleared} 份归档资料` : "没有待清理的归档资料"),
    onError: () => toast("清理没成功，再试一次"),
  });
  const exportData = useMutation({
    mutationFn: () => api.exportData({}),
    onSuccess: (r) => {
      const blob = new Blob([r.json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "虚拟社交空间-我的数据.json";
      a.click();
      URL.revokeObjectURL(url);
      toast("数据已导出");
    },
    onError: () => toast("导出没成功，再试一次"),
  });
  const reset = useMutation({
    mutationFn: () => api.resetAll({}),
    onSuccess: () => {
      setConfirmReset(false);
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
            desc="开启后，添加好友时偶尔能刷到国外及港澳台的朋友；关闭时只刷到国内好友。"
            value={home.settings.foreignFriends}
            onChange={(v) => { update.mutate({ foreignFriends: v }); toast(v ? "已开启，下一叠卡片里可能有远方的朋友" : "已关闭，只刷国内好友"); }} />
          <Toggle label="好友主动联系我"
            desc="开启后，已经聊过的好友偶尔会想起你、主动发来消息；刚加上的新好友不会一上来就打扰你。"
            value={home.settings.proactive}
            onChange={(v) => { update.mutate({ proactive: v }); toast(v ? "已开启，朋友们会偶尔来找你" : "已关闭，朋友们不会主动打扰"); }} />
        </div>
        <p className="text-sm text-[var(--dim)] mt-2">
          待选卡片池：已备好 {home.pool.length} 张（其中 {home.poolPhotoReady} 张生活照已冲洗好）{home.poolPreparing > 0 ? `，另有 ${home.poolPreparing} 张正在后台准备，资料和生活照齐全后自动加入` : ""}，空闲时会自动补满 20 张并缓存，关掉重开不会丢。
        </p>
      </section>

      <section className="paper-card relative p-5 pt-6 mt-6">
        <Washi seed={6} className="-top-2.5 right-12" rotate={4} />
        <h2 className="font-hand text-xl">我的昵称</h2>
        <p className="text-sm text-[var(--dim)] mt-1">朋友们评论区里这样称呼你，俏皮提示里也会用到。</p>
        <form className="flex gap-2 mt-3" onSubmit={(e) => {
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
        <Washi seed={7} className="-top-2.5 left-14" rotate={-3} />
        <h2 className="font-hand text-xl">数据管理</h2>
        <div className="flex flex-wrap gap-3 mt-4">
          <button type="button" onClick={() => exportData.mutate()} disabled={exportData.isPending}
            className="btn-hand bg-[var(--sky)] text-white px-4 py-2 inline-flex items-center gap-1.5 text-sm">
            <Download size={15} />{exportData.isPending ? "导出中…" : "导出全部数据"}
          </button>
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
        <p className="text-sm text-[var(--dim)] mt-3 leading-relaxed">
          被婉拒或点「不喜欢」的卡片会先归档、7 天后自动清理，不会再出现在卡片池里，后台会补一张新的进来。好友数量不限，想加多少加多少。
        </p>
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
  const [chatId, setChatId] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<number | null>(null);
  const [focusMoment, setFocusMoment] = useState<{ id: number; nonce: number } | null>(null);
  // When a profile is opened from inside a chat, returning goes back to
  // that chat with its message scroll position (and draft) restored.
  const [profileReturnChatId, setProfileReturnChatId] = useState<number | null>(null);
  const chatRestoreRef = useRef<{ friendId: number; scrollTop: number; draft: string } | null>(null);
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  const toast = (msg: string) => {
    setToastMsg(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(""), 4200);
  };
  // Live moments arrive unread and stay out of the feed until the
  // user chooses to look (banner / pill / tab), so a friend posting
  // never shoves the reading position around mid-browse, mid-comment
  // or mid-photo. Revealed ids render immediately; the server flag
  // is cleared in the background.
  const [revealedIds, setRevealedIds] = useState<Set<number>>(new Set());
  const [highlightMoment, setHighlightMoment] = useState<{ id: number; nonce: number } | null>(null);
  const [catchUpDone, setCatchUpDone] = useState(false);
  const [feedScrolled, setFeedScrolled] = useState(false);
  const viewRef = useRef({ tab, overlay: false });
  viewRef.current = { tab, overlay: chatId !== null || profileId !== null || deckOpen };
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
    const onScroll = () => setFeedScrolled(window.scrollY > 240);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const home = useQuery({
    queryKey: ["home"],
    queryFn: () => api.getHome({}),
    refetchInterval: (query) =>
      query.state.data?.applications.some((a) => a.status === "pending") ? 4000 : false,
  });
  const data = home.data;

  const bootstrap = useMutation({
    mutationFn: () => api.bootstrap({}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["home"] }),
  });
  const bootstrappingRef = useRef(false);
  useEffect(() => {
    if (data && !data.bootstrapped && data.friends.length === 0 && !bootstrappingRef.current) {
      bootstrappingRef.current = true;
      bootstrap.mutate();
    }
    if (data?.bootstrapped) bootstrappingRef.current = false;
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Backfill typing-style profiles for friends created before they
  // existed (idempotent; a no-op once everyone has one).
  const chatStylesRef = useRef(false);
  useEffect(() => {
    if (chatStylesRef.current) return;
    chatStylesRef.current = true;
    api.ensureChatStyles({}).catch(() => undefined);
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

  const catchUpRef = useRef(false);
  useEffect(() => {
    if (data?.bootstrapped && !catchUpRef.current) {
      catchUpRef.current = true;
      api.catchUp({})
        .then((r) => {
          if (r.newMoments > 0) {
            toast(`你不在的时候，朋友们发了 ${r.newMoments} 条新动态`);
            queryClient.invalidateQueries({ queryKey: ["home"] });
          }
          if (r.proactiveFrom) toast(`${r.proactiveFrom} 给你发了条消息`);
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
        const atFeedTop = view.tab === "moments" && !view.overlay && window.scrollY < 140;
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

  // idle background work: refill card pool toward 20 + generate missing photos one by one
  const bgRunning = useRef(false);
  const poolCount = data?.pool.length ?? 0;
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
          if (refill.poolCount >= 20 && refill.preparingCount === 0 && photo.remaining === 0) break;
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
  }, [bootstrapped, poolCount < 20, hasPendingPhotos]); // eslint-disable-line react-hooks/exhaustive-deps

  const friendById = useMemo(() => new Map((data?.friends ?? []).map((f) => [f.id, f])), [data]);
  const pendingNewMoments = (data?.moments ?? []).filter((m) => m.isNew && !revealedIds.has(m.id));
  const visibleMoments = (data?.moments ?? []).filter((m) => !m.isNew || revealedIds.has(m.id));
  const pendingNewNames = [...new Set(pendingNewMoments.flatMap((m) => {
    const name = friendById.get(m.characterId)?.name;
    return name ? [name] : [];
  }))];
  const unreadTotal = (data?.friends ?? []).reduce((s, f) => s + f.unread, 0);
  const chatFriend = chatId !== null ? friendById.get(chatId) : undefined;
  const profileFriend = profileId !== null ? friendById.get(profileId) : undefined;

  const openChat = (id: number) => {
    chatRestoreRef.current = null;
    setFocusMoment(null); setHighlightMoment(null);
    setProfileReturnChatId(null); setProfileId(null); setDeckOpen(false); setChatId(id);
  };
  const openProfile = (id: number) => {
    chatRestoreRef.current = null;
    setFocusMoment(null); setHighlightMoment(null);
    setProfileReturnChatId(null); setChatId(null); setProfileId(id);
  };
  const openProfileFromChat = (id: number, scrollTop: number, draft: string) => {
    chatRestoreRef.current = { friendId: id, scrollTop, draft };
    setProfileReturnChatId(id); setChatId(null); setProfileId(id);
  };
  const closeProfile = () => {
    if (profileReturnChatId !== null) {
      setProfileId(null); setChatId(profileReturnChatId); setProfileReturnChatId(null);
    } else {
      setProfileId(null);
    }
  };
  const chatFromProfile = (id: number) => {
    // Keep chatRestoreRef: returning via 发消息 restores position too.
    setProfileReturnChatId(null); setProfileId(null); setDeckOpen(false); setChatId(id);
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
  } else if (!data.bootstrapped || data.friends.length === 0) {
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
        {bootstrap.isError && (
          <div className="mt-6">
            <p className="text-sm text-[var(--stamp)]">认识新朋友时出了点小状况</p>
            <button type="button" onClick={() => { bootstrappingRef.current = true; bootstrap.mutate(); }}
              className="btn-hand bg-[var(--accent)] text-[var(--on-accent)] px-6 py-2 mt-3">再试一次</button>
          </div>
        )}
      </div>
    );
  } else if (chatFriend) {
    content = (
      <ChatPage friend={chatFriend} onClose={() => setChatId(null)}
        onOpenProfile={(scrollTop, draft) => openProfileFromChat(chatFriend.id, scrollTop, draft)}
        restore={chatRestoreRef.current?.friendId === chatFriend.id ? chatRestoreRef.current : null}
        onRestored={() => { chatRestoreRef.current = null; }} />
    );
  } else if (profileFriend) {
    content = <ProfilePage home={{ ...data, moments: visibleMoments }} friend={profileFriend} onClose={closeProfile} onChat={chatFromProfile} toast={toast} />;
  } else if (deckOpen) {
    content = <DeckPage home={data} onClose={() => setDeckOpen(false)} toast={toast} onChat={openChat} />;
  } else if (tab === "moments") {
    content = (
      <div className="page-in">
        <PageTitle title="朋友圈" sub="朋友们今天的生活，都贴在这页手帐上" seed={0} />
        <ScrollFade axis="x" dragScroll className="-mx-1" innerClassName="flex gap-3 pb-2 px-1" ariaLabel="好友快捷入口">
          <button type="button" onClick={() => setDeckOpen(true)}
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
        <div className="mt-3">
          <ApplicationsStrip applications={data.applications} onChat={openChat} />
        </div>
        {data.unreadCommentReplies > 0 && (
          <button type="button"
            aria-label={`查看${data.unreadCommentReplies}条新评论回复`}
            onClick={() => {
              const target = data.moments.find((m) => m.unreadReplies > 0);
              if (target) setFocusMoment({ id: target.id, nonce: Date.now() });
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
            <p className="font-hand text-xl mt-3">朋友们正在过自己的生活</p>
            <p className="text-sm text-[var(--dim)] mt-2">稍等一会儿，他们的动态就会贴到这页上。</p>
          </div>
        ) : (
          <div className="grid gap-6 mt-5 lg:grid-cols-2 items-start">
            {visibleMoments.map((m) => (
              <MomentCard key={m.id} moment={m} friend={friendById.get(m.characterId)}
                onProfile={openProfile} nickname={data.settings.nickname}
                focusNonce={focusMoment?.id === m.id ? focusMoment.nonce : undefined}
                highlightNonce={highlightMoment?.id === m.id ? highlightMoment.nonce : undefined}
                onFocusConsumed={focusMoment?.id === m.id ? () => setFocusMoment(null) : undefined}
                onHighlightConsumed={highlightMoment?.id === m.id ? () => setHighlightMoment(null) : undefined}
                gallery={visibleMoments.filter((x) => x.photoUrl).map((x) => {
                  const f = friendById.get(x.characterId);
                  return {
                    id: x.id, src: x.photoUrl!,
                    alt: `${f?.name ?? "好友"}分享的照片`,
                    caption: `${f?.name ?? "好友"} · ${x.location || f?.city || ""}`,
                    anchor: `moment-${x.id}`,
                  };
                })} />
            ))}
          </div>
        )}
      </div>
    );
  } else if (tab === "friends") {
    content = (
      <div className="page-in">
        <PageTitle title="我的好友" sub={`已经有 ${data.friends.length} 位朋友啦，数量不限，想加多少加多少`} seed={1} />
        <button type="button" onClick={() => setDeckOpen(true)}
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
                    <span className="font-hand text-lg leading-tight">{f.name}</span>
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
  const inOverlay = !!(chatFriend || profileFriend || deckOpen);
  const goTab = (t: Tab) => {
    const revealing = t === "moments" && pendingNewMoments.length > 0;
    setTab(t); setChatId(null); setProfileId(null); setDeckOpen(false);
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
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  };

  return (
    <LightboxProvider>
    <div className="min-h-screen">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <PageScrollFades />
      <div className="mx-auto max-w-6xl md:flex md:gap-6 md:px-6">
        <nav aria-label="主导航" className="hidden md:flex flex-col gap-2 w-44 shrink-0 pt-10 sticky top-0 h-screen">
          <div className="font-hand text-2xl px-3 rotate-[-1deg]">虚拟社交空间</div>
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
          <button type="button" onClick={() => { setChatId(null); setProfileId(null); setDeckOpen(true); }}
            className="btn-hand flex items-center gap-2.5 px-4 py-2.5 bg-[var(--mustard)] text-[#4a3808] mt-2">
            <UserPlus size={22} /><span>添加好友</span>
          </button>
        </nav>

        <main className="flex-1 min-w-0 px-4 pb-28 md:pb-12 max-w-3xl mx-auto w-full">
          {content}
        </main>
      </div>

      <nav aria-label="主导航" className="md:hidden fixed bottom-0 inset-x-0 z-40 pb-safe">
        <div className="mx-3 mb-2 paper-card !rounded-full px-2 py-1.5 flex justify-around shadow-lg">
          {tabs.map((t) => (
            <button key={t.key} type="button" onClick={() => goTab(t.key)}
              aria-label={t.label} aria-current={!inOverlay && tab === t.key ? "page" : undefined}
              className={`relative flex flex-col items-center gap-0.5 px-4 py-1.5 rounded-full font-hand text-sm ${
                !inOverlay && tab === t.key ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
              {t.icon}{t.label}
              {!!t.badge && <span className="absolute top-0 right-1 min-w-5 h-5 px-1 rounded-full bg-[var(--stamp)] text-white text-[11px] flex items-center justify-center font-bold">{t.badge}</span>}
            </button>
          ))}
        </div>
      </nav>

      {pendingNewMoments.length > 0 && (inOverlay || tab !== "moments" || feedScrolled) && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-36 md:bottom-20 z-40 max-w-[92vw]">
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

      {toastMsg && (
        <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-24 md:bottom-8 z-50 max-w-[92vw]">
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
