import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

/** Round »Na vrh« button for long forms; appears after scrolling one screen and sits above the fixed footer. */
export function ScrollToTop({ bottomOffset }: { bottomOffset: number }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => setVisible(window.scrollY > window.innerHeight * 0.8);
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  if (!visible) return null;
  return <button
    type="button"
    aria-label="Na vrh obrazca"
    title="Na vrh"
    onClick={() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    }}
    className="fixed right-4 md:right-6 z-[60] flex h-12 w-12 items-center justify-center rounded-full border border-[#E8EBE6] bg-white text-[#121A14] shadow-[0_4px_16px_rgba(0,0,0,0.12)] hover:border-[#157347] hover:text-[#157347] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#157347]/40"
    style={{ bottom: `${bottomOffset + 16}px` }}
    data-testid="button-scroll-top"
  >
    <ArrowUp className="h-5 w-5" />
  </button>;
}
