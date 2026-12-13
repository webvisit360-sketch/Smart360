import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";
import { findAdminHelp } from "@/lib/admin-help";

const STORAGE_KEY = "smart360.adminHelp";
const SELECTOR =
  'button, [role="button"], [role="tab"], [role="switch"], [role="radio"], a.admin-sidebar__item, [data-help]';

function readEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

function textOf(el: Element | null | undefined): string {
  return (el instanceof HTMLElement ? el.innerText : el?.textContent ?? "").trim();
}

function labelCandidates(el: Element): string[] {
  // aria-label is usually the more specific name (e.g. »Dodaj« → »Dodaj fotografije ali video«).
  const out = [el.getAttribute("aria-label") ?? "", textOf(el), el.getAttribute("title") ?? ""];
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) out.push(labelledBy.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(" "));
  if (el.id) out.push(textOf(document.querySelector(`label[for="${CSS.escape(el.id)}"]`)));
  return out.filter(Boolean);
}

function activeTabContext(): string | null {
  const active = document.querySelector('.admin-tenant-sidebar__item[data-active="true"]');
  return active ? textOf(active) : null;
}

/** Help text for an admin control, or null when none is known. */
export function resolveAdminHelp(el: Element): string | null {
  const direct = el.getAttribute("data-help");
  if (direct) return direct;
  const context = activeTabContext();
  for (const label of labelCandidates(el)) {
    const text = findAdminHelp(label, { context });
    if (text) return text;
  }
  return findAdminHelp("", { testId: el.getAttribute("data-testid") });
}

type Tip = { text: string; rect: DOMRect };

/**
 * Admin-wide help: when on, hovering (or keyboard-focusing, or long-pressing
 * on touch) a button shows what it does. The floating »Pomoč« button turns
 * it on or off; the choice is remembered on this device.
 */
/** Visible sidebar slot for the toggle (owner, Dec 2026: the floating button
 * covered the sidebar footer). Hidden slots (mobile) fall back to floating. */
function findSlot(): HTMLElement | null {
  const slot = document.querySelector<HTMLElement>("[data-admin-help-slot]");
  return slot && slot.getClientRects().length > 0 ? slot : null;
}

function useHelpSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setSlot(findSlot()));
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);
  return slot;
}

export function AdminHelpLayer({ bottomOffset = 16 }: { bottomOffset?: number }) {
  const slot = useHelpSlot();
  const [enabled, setEnabled] = useState(readEnabled);
  const [tip, setTip] = useState<Tip | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!enabled) {
      setTip(null);
      return;
    }
    let current: Element | null = null;
    let showTimer: number | undefined;
    let hideTimer: number | undefined;
    let touchShown = false;

    const target = (event: Event): Element | null => {
      const node = event.target;
      if (!(node instanceof Element)) return null;
      const el = node.closest(SELECTOR);
      if (!el || !el.closest('[data-surface="admin"]') || el.closest("[data-admin-help-ignore]")) return null;
      return el;
    };
    const hide = () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(hideTimer);
      current = null;
      setTip(null);
    };
    const show = (el: Element) => {
      const text = resolveAdminHelp(el);
      if (!text || !el.isConnected) return false;
      // Disabled buttons still explain themselves, plus why they are greyed out.
      const disabled = (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";
      const reason = el.getAttribute("title")?.trim();
      const suffix = disabled ? ` Zdaj ni na voljo${reason && reason !== text ? `: ${reason.replace(/\.$/, "")}` : ""}.` : "";
      setTip({ text: text + suffix, rect: el.getBoundingClientRect() });
      return true;
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const el = target(event);
      if (!el || el === current) return;
      hide();
      current = el;
      showTimer = window.setTimeout(() => show(el), 450);
    };
    const onPointerOut = (event: PointerEvent) => {
      if (!current || event.pointerType === "touch") return;
      const to = event.relatedTarget;
      if (to instanceof Node && current.contains(to)) return;
      hide();
    };
    const onPointerDown = (event: PointerEvent) => {
      hide();
      if (event.pointerType !== "touch") return;
      const el = target(event);
      if (!el) return;
      touchShown = false;
      showTimer = window.setTimeout(() => {
        touchShown = show(el);
        if (touchShown) hideTimer = window.setTimeout(hide, 5000);
      }, 500);
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (event.pointerType === "touch" && !touchShown) window.clearTimeout(showTimer);
    };
    const onContextMenu = (event: Event) => {
      // Long-press on a button would open the system menu over the help.
      if (touchShown && target(event)) event.preventDefault();
    };
    const onFocusIn = (event: FocusEvent) => {
      const el = target(event);
      if (!el || !(el as HTMLElement).matches?.(":focus-visible")) return;
      hide();
      current = el;
      show(el);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerEnd, true);
    document.addEventListener("pointercancel", onPointerEnd, true);
    document.addEventListener("contextmenu", onContextMenu, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", hide, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      hide();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerEnd, true);
      document.removeEventListener("pointercancel", onPointerEnd, true);
      document.removeEventListener("contextmenu", onContextMenu, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", hide, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [enabled]);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  const toggle = () => {
    const next = !enabled;
    setEnabled(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      /* private mode: the choice lasts for this page only */
    }
    setNotice(
      next
        ? "Pomoč je vklopljena. Zadržite miško nad gumbom — na telefonu gumb pridržite."
        : "Pomoč je izklopljena.",
    );
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4000);
  };

  const font = { fontFamily: 'Archivo, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' };
  const colors = enabled
    ? "border-[#157347] bg-[#157347] text-white hover:bg-[#12643D]"
    : "border-[#E8EBE6] bg-white text-[#66716A] hover:text-[#121A14]";
  const button = (floating: boolean) => (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={enabled}
      data-admin-help-ignore
      data-testid="button-admin-help-toggle"
      data-placement={floating ? "floating" : "sidebar"}
      title={enabled ? "Izklopi pomoč pri gumbih" : "Vklopi pomoč pri gumbih"}
      style={floating ? { left: 12, bottom: `calc(${bottomOffset}px + env(safe-area-inset-bottom))`, ...font } : font}
      className={`${floating ? "fixed z-[60] shadow-md" : "self-start"} flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-bold transition-colors ${colors}`}
    >
      <CircleHelp className="h-4 w-4" aria-hidden />
      Pomoč: {enabled ? "vklopljena" : "izklopljena"}
    </button>
  );

  return (
    <>
      {slot && createPortal(
        <>
          {button(false)}
          {notice && <div role="status" className="mt-2 max-w-[260px] rounded-[10px] border border-[#E8EBE6] bg-white px-3 py-2 text-[13px] leading-snug text-[#121A14]" style={font}>{notice}</div>}
        </>,
        slot,
      )}
      {createPortal(
        <div style={font}>
          {!slot && button(true)}
          {!slot && notice && (
            <div
              role="status"
              style={{ left: 12, bottom: `calc(${bottomOffset + 44}px + env(safe-area-inset-bottom))` }}
              className="pointer-events-none fixed z-[60] max-w-[280px] rounded-[10px] border border-[#E8EBE6] bg-white px-3 py-2 text-[13px] leading-snug text-[#121A14] shadow-lg"
            >
              {notice}
            </div>
          )}
          {tip && <HelpBubble tip={tip} />}
        </div>,
        document.body,
      )}
    </>
  );
}

function HelpBubble({ tip }: { tip: Tip }) {
  const width = Math.min(300, window.innerWidth - 16);
  const left = Math.max(8, Math.min(tip.rect.left + tip.rect.width / 2 - width / 2, window.innerWidth - width - 8));
  const below = tip.rect.bottom + 8;
  const placeAbove = below + 90 > window.innerHeight && tip.rect.top > 100;
  return (
    <div
      role="tooltip"
      data-testid="admin-help-bubble"
      style={{
        left,
        width,
        ...(placeAbove ? { bottom: window.innerHeight - tip.rect.top + 8 } : { top: below }),
      }}
      className="pointer-events-none fixed z-[70] flex gap-2 rounded-[10px] border border-[#E8EBE6] bg-white px-3 py-2 text-[13px] font-medium leading-snug text-[#121A14] shadow-lg"
    >
      <CircleHelp className="mt-[1px] h-4 w-4 shrink-0 text-[#157347]" aria-hidden />
      <span>{tip.text}</span>
    </div>
  );
}
