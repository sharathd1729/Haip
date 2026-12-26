// Hand-drawn line SVGs for concept D: small stroke icons of real things, and one vignette per kind of business.
// All decorative (aria-hidden); the text next to them carries the meaning.
import type { ReactNode } from "react";
import d from "./drawings.module.css";

type IconProps = { className?: string };

function Icon({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export const MessageIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 5h16v11H9l-5 4z" />
  </Icon>
);
export const PhoneIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 3h3l2 5-2 1.5a11 11 0 0 0 5.5 5.5L16 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z" />
  </Icon>
);
export const CalendarIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="15" />
    <path d="M3.5 10h17M8 3v4M16 3v4" />
  </Icon>
);
export const MailIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5.5" width="17" height="13" />
    <path d="M4 6.5l8 6 8-6" />
  </Icon>
);
export const ReceiptIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </Icon>
);
export const ClipboardIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="5" y="4.5" width="14" height="16.5" />
    <path d="M9 3h6v3H9zM8.5 12l2 2 4-4M8.5 17h7" />
  </Icon>
);
export const RupeeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 4h11M7 8.5h11M7 4h3.5a4.5 4.5 0 0 1 0 9H7l8 7" />
  </Icon>
);
export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);
export const ArrowIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 12h15M13 6l6 6-6 6" />
  </Icon>
);

/* ---------- vignettes (240 x 140), ink line with one oxblood element ---------- */

function Vignette({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 240 140"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** Villa with a pool and a late moon. */
export const VillaDrawing = ({ className }: { className?: string }) => (
  <Vignette className={className}>
    <path d="M10 120h220" />
    <path d="M30 120V70l45-32 45 32v50" />
    <path d="M22 76l53-38 53 38" />
    <rect x="62" y="88" width="26" height="32" />
    <path d="M40 84h14v14H40zM96 84h14v14H96z" />
    <rect x="132" y="98" width="88" height="22" />
    <path d="M140 106c6-4 10 4 16 0s10 4 16 0 10 4 16 0 10 4 16 0" className={d.ox} />
    <path d="M140 113c6-4 10 4 16 0s10 4 16 0 10 4 16 0 10 4 16 0" />
    <path d="M196 30a14 14 0 1 0 12 22 11 11 0 0 1-12-22z" className={d.ox} />
  </Vignette>
);

/** Hotel front with arched door and a room key. */
export const HotelDrawing = ({ className }: { className?: string }) => (
  <Vignette className={className}>
    <path d="M10 124h220" />
    <path d="M44 124V22h112v102" />
    <path d="M58 36h16v16H58zM92 36h16v16H92zM126 36h16v16h-16zM58 66h16v16H58zM126 66h16v16h-16z" />
    <path d="M88 124V96a12 12 0 0 1 24 0v28" />
    <circle cx="190" cy="78" r="9" className={d.ox} />
    <path d="M190 87v28M190 104h8M190 111h6" className={d.ox} />
  </Vignette>
);

/** Farmhouse with a fence and a tree. */
export const FarmDrawing = ({ className }: { className?: string }) => (
  <Vignette className={className}>
    <path d="M10 122h220" />
    <path d="M40 122V74l40-30 40 30v48" />
    <path d="M30 80l50-38 50 38" />
    <path d="M70 122V96h20v26" />
    <path d="M140 122v-24M156 122v-24M172 122v-24M188 122v-24M134 104h60M134 114h60" />
    <circle cx="208" cy="58" r="20" className={d.ox} />
    <path d="M208 78v44" />
  </Vignette>
);

/** Apartment block and a calendar that closes the same dates everywhere. */
export const ApartmentDrawing = ({ className }: { className?: string }) => (
  <Vignette className={className}>
    <path d="M10 124h220" />
    <path d="M30 124V20h80v104" />
    <path d="M44 34h14v12H44zM82 34h14v12H82zM44 60h14v12H44zM82 60h14v12H82zM44 86h14v12H44zM82 86h14v12H82z" />
    <rect x="140" y="44" width="76" height="66" />
    <path d="M140 62h76M158 36v14M198 36v14" />
    <path d="M150 74h10M168 74h10M186 74h10M150 88h10" />
    <path d="M168 88h28v12h-28z" className={d.ox} />
  </Vignette>
);

/** Caravan on a road. */
export const CaravanDrawing = ({ className }: { className?: string }) => (
  <Vignette className={className}>
    <path d="M10 122h220" strokeDasharray="10 8" />
    <path d="M28 108V52h130l24 26v30z" />
    <path d="M44 64h30v20H44zM88 64h30v20H88z" />
    <path d="M158 52v26h24" />
    <circle cx="66" cy="110" r="10" className={d.ox} />
    <circle cx="150" cy="110" r="10" className={d.ox} />
    <path d="M196 40c8 0 14 6 14 14 0 10-14 22-14 22s-14-12-14-22c0-8 6-14 14-14z" />
  </Vignette>
);

/** Several roofs, one owner. */
export const MultiDrawing = ({ className }: { className?: string }) => (
  <Vignette className={className}>
    <path d="M10 124h220" />
    <path d="M20 124V84l28-22 28 22v40" />
    <path d="M86 124V64l38-30 38 30v60" className={d.ox} />
    <path d="M172 124V90l24-18 24 18v34" />
    <path d="M40 104h16v20H40zM114 96h20v28h-20zM188 104h16v20h-16z" />
  </Vignette>
);

/** The pool as the caretaker's photo shows it (inside the ops mock). */
export const PoolPhoto = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 160 100" fill="none" aria-hidden="true" focusable="false">
    <rect width="160" height="100" className={d.sky} />
    <path d="M0 62h160v38H0z" className={d.water} />
    <path
      d="M8 74c8-5 14 5 22 0s14 5 22 0 14 5 22 0 14 5 22 0 14 5 22 0 14 5 22 0"
      className={d.wave}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path
      d="M18 88c8-5 14 5 22 0s14 5 22 0 14 5 22 0 14 5 22 0 14 5 22 0"
      className={d.wave}
      strokeWidth="1.5"
      strokeLinecap="round"
    />
    <path d="M18 62V30l30-18 30 18v32" className={d.line} strokeWidth="1.5" />
    <path d="M120 62V36M120 36c-10-2-16 4-18 10M120 36c10-2 16 4 18 10M120 36c-2-8 2-14 8-16" className={d.line} strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);
