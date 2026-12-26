// Hand-drawn flat scenes for concept C (no photos exist). One palette, one style: banded skies,
// layered hills, laterite walls, terracotta roofs. All decorative: aria-hidden.
import type { ReactNode } from "react";

const C = {
  sky1: "#ECBC94",
  sky2: "#F0C8A2",
  sky3: "#F4D8B6",
  sun: "#F8E6C8",
  hillFar: "#B9BE9C",
  hillMid: "#8FA585",
  hillNear: "#6D9070",
  grass: "#557A5B",
  grassDark: "#3F6B50",
  leaf: "#2F5A40",
  bush: "#5F8264",
  trunk: "#5A3B2A",
  wall: "#C46A40",
  wallLine: "#AD5A35",
  roof: "#8E3B1F",
  roofDark: "#6E2C16",
  roofTop: "#7A3119",
  veranda: "#EBD7B6",
  pillar: "#F4E7D1",
  glow: "#F3C875",
  deck: "#E9D4B0",
  deckLine: "#D7BD94",
  water: "#3E7C78",
  waterDeep: "#336B67",
  ripple: "#9CCAC1",
  wood: "#6B4630",
  paper: "#FFFCF6",
  ink: "#2A211C",
  terra: "#A3431F",
  terraSoft: "#E9B497",
  green: "#2D5A45",
  sand: "#F1E4CC",
  sandHill: "#E2D0AE",
  sandGround: "#D6C29E",
  skin1: "#B97A53",
  skin2: "#8E5A3A",
  hair: "#2B1E17",
  night: "#26302D",
  nightHill: "#33413C",
};

function Svg({ vb, className, children }: { vb: string; className?: string; children: ReactNode }) {
  return (
    <svg viewBox={vb} className={className} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

function Oak({ x, base, h }: { x: number; base: number; h: number }) {
  const top = base - h;
  return (
    <g>
      <rect x={x - 2.5} y={top} width="5" height={h} fill={C.trunk} />
      {[0.12, 0.3, 0.48, 0.66].map((t, i) => (
        <ellipse key={t} cx={x + (i % 2 ? 13 : -13)} cy={top + h * t} rx="19" ry="9" fill={i % 2 ? "#4F7A5A" : "#5E8A66"} />
      ))}
      <ellipse cx={x} cy={top} rx="15" ry="10" fill="#4F7A5A" />
    </g>
  );
}

function Person({ x, base, h, shirt, skin = C.skin1 }: { x: number; base: number; h: number; shirt: string; skin?: string }) {
  const top = base - h;
  const r = h * 0.15;
  const w = h * 0.19;
  return (
    <g>
      <path
        d={`M${x - w} ${base} L${x - w * 0.86} ${top + h * 0.42} Q${x} ${top + h * 0.3} ${x + w * 0.86} ${top + h * 0.42} L${x + w} ${base}Z`}
        fill={shirt}
      />
      <circle cx={x} cy={top + r + 1} r={r} fill={skin} />
      <path d={`M${x - r} ${top + r + 1} a${r} ${r} 0 0 1 ${2 * r} 0Z`} fill={C.hair} />
    </g>
  );
}

function SandBackdrop({ w, h }: { w: number; h: number }) {
  return (
    <>
      <rect width={w} height={h} fill={C.sand} />
      <path d={`M0 ${h * 0.74}C${w * 0.22} ${h * 0.64} ${w * 0.47} ${h * 0.67} ${w * 0.69} ${h * 0.7}C${w * 0.83} ${h * 0.67} ${w * 0.94} ${h * 0.69} ${w} ${h * 0.7}V${h}H0Z`} fill={C.sandHill} />
      <rect y={h * 0.86} width={w} height={h * 0.14} fill={C.sandGround} />
    </>
  );
}

function Villa({ x, base, s = 1 }: { x: number; base: number; s?: number }) {
  // A small Coorg villa: laterite wall, sloped tiled roof, lit windows. Origin = bottom centre.
  return (
    <g transform={`translate(${x} ${base}) scale(${s})`}>
      <polygon points="-62,-46 -40,-70 40,-70 62,-46" fill={C.roof} />
      <rect x="-64" y="-48" width="128" height="5" fill={C.roofDark} />
      <rect x="-54" y="-43" width="108" height="43" fill={C.wall} />
      <rect x="-12" y="-32" width="16" height="32" fill={C.glow} />
      <rect x="-42" y="-30" width="16" height="14" fill={C.glow} />
      <rect x="20" y="-30" width="16" height="14" fill={C.glow} />
    </g>
  );
}

/* ---------------- Hero: a Coorg villa with a pool among coffee hills, at dusk ---------------- */

export function HeroScene({ className }: { className?: string }) {
  const roofLines = [262, 278, 294].map((y) => {
    const dx = ((306 - y) * 68) / 60;
    return <line key={y} x1={158 + dx} y1={y} x2={482 - dx} y2={y} stroke={C.roofDark} strokeWidth="1.6" />;
  });
  const blocks = [318, 336, 354].map((y) => (
    <line key={y} x1="182" y1={y} x2="458" y2={y} stroke={C.wallLine} strokeWidth="1.4" />
  ));
  return (
    <Svg vb="0 0 640 520" className={className}>
      <defs>
        <pattern id="cc-coffee" width="16" height="11" patternUnits="userSpaceOnUse">
          <circle cx="4" cy="5" r="3.2" fill={C.bush} />
          <circle cx="12" cy="10.5" r="3.2" fill={C.bush} />
        </pattern>
        <pattern id="cc-coffee2" width="18" height="12" patternUnits="userSpaceOnUse">
          <circle cx="5" cy="6" r="3.8" fill="#4E7556" />
          <circle cx="14" cy="11.5" r="3.8" fill="#4E7556" />
        </pattern>
      </defs>
      <rect width="640" height="520" fill={C.sky3} />
      <rect width="640" height="150" fill={C.sky1} />
      <rect y="150" width="640" height="70" fill={C.sky2} />
      <circle cx="468" cy="214" r="44" fill={C.sun} />
      <path d="M150 110q6-6 12 0q6-6 12 0M196 92q4-4 8 0q4-4 8 0" stroke="#7A4E36" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M0 246C70 206 150 212 222 236C300 196 410 186 500 222C560 204 610 212 640 224V520H0Z" fill={C.hillFar} />
      <path d="M0 298C96 256 190 266 292 288C396 250 520 252 640 276V520H0Z" fill={C.hillMid} />
      <path d="M0 298C96 256 190 266 292 288C396 250 520 252 640 276V520H0Z" fill="url(#cc-coffee)" opacity="0.7" />
      <path d="M0 352C150 330 420 334 640 348V520H0Z" fill={C.hillNear} />
      <path d="M0 352C150 330 420 334 640 348V520H0Z" fill="url(#cc-coffee2)" opacity="0.55" />
      <Oak x={58} base={374} h={236} />
      <Oak x={108} base={382} h={186} />
      <Oak x={586} base={372} h={226} />
      <Oak x={620} base={384} h={170} />
      <path d="M0 384C200 374 440 376 640 384V520H0Z" fill={C.grass} />

      {/* villa */}
      <rect x="152" y="372" width="336" height="14" fill="#DCC39C" />
      <rect x="182" y="300" width="276" height="74" fill={C.wall} />
      {blocks}
      <rect x="202" y="312" width="236" height="62" fill={C.veranda} />
      <rect x="226" y="328" width="26" height="30" fill={C.glow} />
      <rect x="388" y="328" width="26" height="30" fill={C.glow} />
      <rect x="305" y="322" width="30" height="50" fill={C.glow} />
      <path d="M320 322v50M305 346h30M239 328v30M401 328v30" stroke="#B9874B" strokeWidth="1.5" />
      {[206, 262, 366, 428].map((px) => (
        <g key={px}>
          <rect x={px} y="312" width="9" height="60" fill={C.pillar} />
          <rect x={px - 3} y="310" width="15" height="5" fill="#E3D2B4" />
        </g>
      ))}
      <path d="M284 310v9M356 310v9" stroke={C.wood} strokeWidth="1.5" />
      <circle cx="284" cy="322" r="3.5" fill="#F8DA8E" />
      <circle cx="356" cy="322" r="3.5" fill="#F8DA8E" />
      <polygon points="158,306 226,246 414,246 482,306" fill={C.roof} />
      {roofLines}
      <rect x="152" y="302" width="336" height="8" fill={C.roofDark} />
      <polygon points="246,247 284,214 356,214 394,247" fill={C.roofTop} />
      <rect x="282" y="209" width="76" height="6" fill="#5E2410" />
      <rect x="296" y="372" width="48" height="6" fill="#E6CFAA" />
      <rect x="290" y="378" width="60" height="6" fill="#E0C79F" />

      {/* deck and pool */}
      <rect x="150" y="392" width="362" height="86" rx="6" fill={C.deck} />
      {[178, 214, 250, 286, 322, 358, 394, 430, 466].map((lx) => (
        <line key={lx} x1={lx} y1="394" x2={lx} y2="476" stroke={C.deckLine} strokeWidth="1.2" />
      ))}
      <rect x="168" y="404" width="252" height="58" rx="4" fill={C.water} />
      <rect x="168" y="404" width="252" height="8" rx="3" fill={C.waterDeep} />
      <rect x="232" y="416" width="10" height="20" fill={C.glow} opacity="0.45" />
      <rect x="312" y="416" width="14" height="30" fill={C.glow} opacity="0.45" />
      <rect x="394" y="416" width="10" height="20" fill={C.glow} opacity="0.45" />
      <path d="M190 430h38M262 446h46M344 428h40M206 452h30" stroke={C.ripple} strokeWidth="2" strokeLinecap="round" />
      <g>
        <rect x="438" y="436" width="54" height="9" rx="2" fill={C.pillar} />
        <path d="M438 445v12M488 445v12M492 436l10-16" stroke={C.wood} strokeWidth="3" strokeLinecap="round" />
        <rect x="446" y="454" width="58" height="9" rx="2" fill={C.pillar} />
        <path d="M446 463v10M500 463v10M504 454l10-16" stroke={C.wood} strokeWidth="3" strokeLinecap="round" />
        <rect x="452" y="452" width="22" height="4" fill={C.terra} />
      </g>

      {/* areca palm */}
      <path d="M548 480C543 410 552 350 545 286" stroke="#7A5A3E" strokeWidth="5" fill="none" strokeLinecap="round" />
      <path
        d="M545 286C522 274 505 282 493 298M545 286C567 272 587 278 599 296M545 286C535 264 519 256 507 258M545 286C559 262 575 256 589 260M545 286C547 268 549 256 553 246"
        stroke={C.grassDark}
        strokeWidth="5"
        fill="none"
        strokeLinecap="round"
      />
      <rect y="478" width="640" height="42" fill="#4A6F51" />
      <path d="M0 520C8 476 36 450 70 438C58 470 40 498 34 520ZM40 520C58 482 92 466 120 462C100 484 82 504 78 520Z" fill={C.leaf} />
      <path d="M640 520C628 480 600 458 566 450C580 478 600 500 604 520ZM596 520C584 490 556 474 530 470C548 490 564 506 566 520Z" fill={C.leaf} />
    </Svg>
  );
}

/* ---------------- Journey vignettes (360 x 150) ---------------- */

export function DiscoverScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <SandBackdrop w={360} h={150} />
      <path d="M86 80C120 60 140 110 176 88S236 60 270 78" stroke={C.wood} strokeWidth="2" strokeDasharray="4 6" fill="none" />
      {/* phone with a photo post */}
      <rect x="40" y="20" width="62" height="116" rx="10" fill={C.ink} />
      <rect x="45" y="30" width="52" height="94" rx="4" fill={C.paper} />
      <rect x="49" y="36" width="44" height="40" fill="#8FA585" />
      <rect x="49" y="64" width="44" height="12" fill={C.water} />
      <polygon points="56,58 71,46 86,58" fill={C.roof} />
      <rect x="60" y="56" width="22" height="9" fill={C.wall} />
      <rect x="49" y="84" width="34" height="4" rx="2" fill="#CDBB9C" />
      <rect x="49" y="92" width="24" height="4" rx="2" fill="#CDBB9C" />
      {/* map card with a pin */}
      <rect x="140" y="34" width="84" height="88" rx="8" fill={C.paper} stroke="#D8C6A6" />
      <path d="M140 70h84M176 34v88M140 100l40-30 44 20" stroke="#E6D8BE" strokeWidth="5" fill="none" />
      <path d="M182 82s-14-12-14-22a14 14 0 0 1 28 0c0 10-14 22-14 22z" fill={C.terra} />
      <circle cx="182" cy="60" r="5" fill={C.paper} />
      {/* website window */}
      <rect x="252" y="30" width="88" height="92" rx="8" fill={C.paper} stroke="#D8C6A6" />
      <rect x="252" y="30" width="88" height="14" rx="8" fill="#E6D8BE" />
      <circle cx="262" cy="37" r="2.5" fill={C.wood} />
      <circle cx="270" cy="37" r="2.5" fill={C.wood} />
      <rect x="260" y="50" width="72" height="34" fill="#B9BE9C" />
      <polygon points="276,76 292,62 308,76" fill={C.roof} />
      <rect x="280" y="74" width="24" height="10" fill={C.wall} />
      <rect x="260" y="92" width="50" height="4" rx="2" fill="#CDBB9C" />
      <rect x="260" y="104" width="40" height="11" rx="5" fill={C.green} />
    </Svg>
  );
}

export function NightScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <rect width="360" height="150" fill={C.night} />
      <circle cx="300" cy="36" r="16" fill={C.sand} />
      <circle cx="308" cy="30" r="15" fill={C.night} />
      <path d="M0 112C70 92 150 98 220 106C280 98 330 100 360 104V150H0Z" fill={C.nightHill} />
      <path d="M0 128C110 120 250 122 360 126V150H0Z" fill="#2B3834" />
      <Villa x={86} base={126} s={0.6} />
      <rect x="150" y="18" width="64" height="120" rx="11" fill="#141917" />
      <rect x="155" y="28" width="54" height="100" rx="4" fill="#EFE7D7" />
      <rect x="159" y="36" width="38" height="18" rx="5" fill="#FFFFFF" />
      <rect x="163" y="41" width="26" height="3" rx="1.5" fill="#B9A58C" />
      <rect x="163" y="47" width="18" height="3" rx="1.5" fill="#B9A58C" />
      <rect x="167" y="62" width="38" height="24" rx="5" fill={C.terraSoft} />
      <rect x="171" y="67" width="28" height="3" rx="1.5" fill={C.terra} />
      <rect x="171" y="73" width="22" height="3" rx="1.5" fill={C.terra} />
      <rect x="171" y="79" width="14" height="3" rx="1.5" fill={C.terra} />
      {/* wall clock at 11:40 */}
      <circle cx="262" cy="96" r="22" fill="#EFE7D7" />
      <circle cx="262" cy="96" r="22" fill="none" stroke={C.wood} strokeWidth="3" />
      <path d="M262 96l-3-11M262 96l-12 -7" stroke={C.ink} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="262" cy="96" r="2" fill={C.ink} />
    </Svg>
  );
}

export function QuoteScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <SandBackdrop w={360} h={150} />
      <rect x="66" y="16" width="104" height="124" rx="4" fill={C.paper} stroke="#D8C6A6" />
      <rect x="78" y="28" width="50" height="7" rx="2" fill={C.roof} />
      {[46, 58, 70, 82].map((y) => (
        <g key={y}>
          <rect x="78" y={y} width="44" height="4" rx="2" fill="#CDBB9C" />
          <rect x="140" y={y} width="18" height="4" rx="2" fill="#CDBB9C" />
        </g>
      ))}
      <line x1="78" y1="96" x2="158" y2="96" stroke="#D8C6A6" />
      <rect x="78" y="104" width="34" height="6" rx="2" fill={C.ink} />
      <rect x="128" y="104" width="30" height="6" rx="2" fill={C.terra} />
      <rect x="78" y="120" width="80" height="12" rx="6" fill={C.green} />
      {/* coins */}
      {[0, 1, 2, 3].map((i) => (
        <ellipse key={i} cx="222" cy={124 - i * 9} rx="24" ry="8" fill={i % 2 ? "#C98F4A" : "#B47C3C"} stroke="#8C5F2C" />
      ))}
      <path d="M214 88h16M214 92h16M216 88c5 0 7 1 7 2.5s-2 2.5-7 2.5l7 6" stroke="#6B4630" strokeWidth="1.6" fill="none" transform="translate(0 -6)" />
      {/* paid tick on a phone */}
      <rect x="266" y="44" width="50" height="90" rx="9" fill={C.ink} />
      <rect x="270" y="52" width="42" height="72" rx="3" fill={C.paper} />
      <circle cx="291" cy="80" r="13" fill={C.green} />
      <path d="M285 80l4 4 8-8" stroke={C.paper} strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="279" y="100" width="24" height="4" rx="2" fill="#CDBB9C" />
    </Svg>
  );
}

export function FormScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <SandBackdrop w={360} h={150} />
      <rect x="92" y="14" width="96" height="126" rx="6" fill={C.wood} />
      <rect x="100" y="24" width="80" height="110" rx="2" fill={C.paper} />
      <rect x="122" y="10" width="36" height="12" rx="3" fill="#8C6A4E" />
      {[36, 60, 84, 108].map((y) => (
        <g key={y}>
          <circle cx="112" cy={y + 6} r="6" fill={C.green} />
          <path d={`M109 ${y + 6}l2 2 4-4`} stroke={C.paper} strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <rect x="124" y={y + 2} width="46" height="4" rx="2" fill="#CDBB9C" />
          <rect x="124" y={y + 9} width="30" height="3" rx="1.5" fill="#E0D2B8" />
        </g>
      ))}
      <g transform="rotate(-6 250 92)">
        <rect x="206" y="62" width="96" height="60" rx="6" fill={C.paper} stroke="#D8C6A6" />
        <rect x="206" y="62" width="96" height="12" rx="6" fill={C.terra} />
        <rect x="216" y="82" width="26" height="30" rx="3" fill="#E6D8BE" />
        <circle cx="229" cy="92" r="6" fill={C.skin1} />
        <path d="M219 112c2-8 18-8 20 0" fill={C.green} />
        <rect x="250" y="84" width="42" height="4" rx="2" fill="#CDBB9C" />
        <rect x="250" y="94" width="34" height="4" rx="2" fill="#CDBB9C" />
        <rect x="250" y="104" width="24" height="4" rx="2" fill="#CDBB9C" />
      </g>
    </Svg>
  );
}

export function CaretakerScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <rect width="360" height="150" fill={C.sky3} />
      <path d="M0 70C80 50 170 56 250 64C300 58 340 60 360 62V150H0Z" fill={C.hillMid} />
      <rect y="100" width="360" height="50" fill={C.deck} />
      <rect x="40" y="108" width="190" height="32" rx="3" fill={C.water} />
      <rect x="40" y="108" width="190" height="6" rx="2" fill={C.waterDeep} />
      <path d="M62 124h30M120 132h40M180 122h30" stroke={C.ripple} strokeWidth="2" strokeLinecap="round" />
      <rect x="0" y="40" width="34" height="62" fill={C.wall} />
      <polygon points="-6,44 20,26 44,44" fill={C.roof} />
      <Person x={276} base={140} h={92} shirt={C.green} skin={C.skin2} />
      <rect x="244" y="74" width="20" height="30" rx="3" fill={C.ink} transform="rotate(-12 254 89)" />
      <path d="M262 86l12 6" stroke={C.skin2} strokeWidth="6" strokeLinecap="round" />
      {/* chlorine test kit */}
      <rect x="306" y="112" width="20" height="28" rx="3" fill={C.paper} stroke="#D8C6A6" />
      <rect x="306" y="120" width="20" height="8" fill="#F0D36E" />
      <rect x="311" y="106" width="10" height="7" rx="1" fill={C.terra} />
    </Svg>
  );
}

export function ArrivalScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <rect width="360" height="150" fill={C.sky2} />
      <path d="M0 74C90 54 200 60 360 70V150H0Z" fill={C.hillMid} />
      <rect y="118" width="360" height="32" fill={C.sandGround} />
      {/* gate */}
      <rect x="196" y="56" width="16" height="64" fill={C.wall} />
      <rect x="338" y="56" width="16" height="64" fill={C.wall} />
      <rect x="192" y="50" width="24" height="8" fill={C.roof} />
      <rect x="334" y="50" width="24" height="8" fill={C.roof} />
      <Villa x={276} base={118} s={0.62} />
      {/* car */}
      <path d="M18 116v-16l14-14h54l18 14h10v16z" fill={C.green} />
      <path d="M36 98l8-8h20v8zM70 90h14l10 8H70z" fill="#CFE0D8" />
      <circle cx="40" cy="118" r="8" fill={C.ink} />
      <circle cx="96" cy="118" r="8" fill={C.ink} />
      {/* family + host handing a key */}
      <Person x={134} base={130} h={60} shirt={C.terra} />
      <Person x={154} base={130} h={56} shirt="#C98F4A" skin={C.skin2} />
      <Person x={170} base={130} h={36} shirt={C.water} />
      <Person x={184} base={130} h={30} shirt="#7A5A3E" skin={C.skin2} />
      <Person x={236} base={130} h={62} shirt={C.ink} skin={C.skin2} />
      <path d="M222 102l-8 2" stroke={C.skin2} strokeWidth="5" strokeLinecap="round" />
      <circle cx="210" cy="104" r="3.5" fill="none" stroke="#C98F4A" strokeWidth="2" />
      <path d="M206 104h-7" stroke="#C98F4A" strokeWidth="2" />
      <rect x="140" y="118" width="20" height="14" rx="2" fill={C.wood} />
    </Svg>
  );
}

export function CheckoutScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <SandBackdrop w={360} h={150} />
      <rect x="60" y="14" width="80" height="116" fill={C.wall} />
      <rect x="70" y="22" width="60" height="108" fill="#3A2A20" />
      <path d="M70 22l40 10v104l-40-6z" fill={C.wood} />
      <circle cx="102" cy="80" r="3" fill={C.glow} />
      {/* suitcase rolling out */}
      <rect x="160" y="78" width="46" height="52" rx="6" fill={C.terra} />
      <path d="M174 78v-14h18v14" stroke={C.ink} strokeWidth="3" fill="none" />
      <path d="M160 96h46" stroke="#8A3518" strokeWidth="2" />
      <circle cx="168" cy="134" r="4" fill={C.ink} />
      <circle cx="198" cy="134" r="4" fill={C.ink} />
      {/* clipboard with checks */}
      <rect x="236" y="26" width="76" height="102" rx="5" fill={C.wood} />
      <rect x="242" y="34" width="64" height="88" rx="2" fill={C.paper} />
      {[44, 62, 80, 98].map((y) => (
        <g key={y}>
          <path d={`M250 ${y + 3}l3 3 6-6`} stroke={C.green} strokeWidth="2" fill="none" strokeLinecap="round" />
          <rect x="264" y={y + 1} width="34" height="4" rx="2" fill="#CDBB9C" />
        </g>
      ))}
    </Svg>
  );
}

export function ReviewScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <rect width="360" height="150" fill={C.sky3} />
      <path d="M0 96C80 76 170 82 250 90C300 84 340 86 360 88V150H0Z" fill={C.hillMid} />
      <path d="M0 96C80 76 170 82 250 90C300 84 340 86 360 88V150H0Z" fill="url(#cc-coffee)" opacity="0.6" />
      <rect y="126" width="360" height="24" fill={C.grass} />
      <rect x="118" y="12" width="124" height="128" rx="14" fill={C.ink} />
      <rect x="125" y="24" width="110" height="104" rx="5" fill={C.paper} />
      <rect x="132" y="32" width="84" height="22" rx="6" fill="#EFE7D7" />
      <rect x="138" y="38" width="64" height="4" rx="2" fill="#B9A58C" />
      <rect x="138" y="45" width="40" height="4" rx="2" fill="#B9A58C" />
      {["1", "2", "3", "4", "5"].map((n, i) => (
        <g key={n}>
          <rect x={132 + i * 20} y="64" width="16" height="16" rx="4" fill={n === "5" ? C.terra : "#EFE7D7"} />
          <text x={140 + i * 20} y="76" textAnchor="middle" fontSize="10" fontWeight="700" fill={n === "5" ? C.paper : C.ink}>
            {n}
          </text>
        </g>
      ))}
      <rect x="160" y="92" width="68" height="26" rx="6" fill={C.terraSoft} />
      <rect x="166" y="98" width="50" height="4" rx="2" fill={C.terra} />
      <rect x="166" y="106" width="36" height="4" rx="2" fill={C.terra} />
    </Svg>
  );
}

export function BooksScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 360 150" className={className}>
      <SandBackdrop w={360} h={150} />
      <rect x="56" y="14" width="104" height="126" rx="4" fill={C.paper} stroke="#D8C6A6" />
      <rect x="56" y="14" width="104" height="18" rx="4" fill={C.wood} />
      <rect x="66" y="20" width="40" height="6" rx="2" fill={C.paper} />
      {[44, 56, 68, 80, 92].map((y) => (
        <g key={y}>
          <rect x="66" y={y} width="50" height="4" rx="2" fill="#CDBB9C" />
          <rect x="130" y={y} width="20" height="4" rx="2" fill="#CDBB9C" />
        </g>
      ))}
      <rect x="66" y="112" width="84" height="14" rx="3" fill="#F3E6D6" />
      <rect x="72" y="117" width="30" height="4" rx="2" fill={C.ink} />
      <rect x="124" y="117" width="20" height="4" rx="2" fill={C.terra} />
      {/* bar chart */}
      <rect x="196" y="24" width="128" height="112" rx="8" fill={C.paper} stroke="#D8C6A6" />
      <line x1="208" y1="122" x2="312" y2="122" stroke="#D8C6A6" />
      <rect x="216" y="40" width="20" height="82" rx="2" fill={C.green} />
      <rect x="246" y="98" width="20" height="24" rx="2" fill={C.wood} />
      <rect x="276" y="54" width="20" height="68" rx="2" fill={C.terra} />
    </Svg>
  );
}

/* ---------------- Use-case vignettes (240 x 110) ---------------- */

function UBase({ children, className, sky = C.sky3 }: { children: ReactNode; className?: string; sky?: string }) {
  return (
    <Svg vb="0 0 240 110" className={className}>
      <rect width="240" height="110" fill={sky} />
      <path d="M0 70C60 52 130 56 240 64V110H0Z" fill={C.hillFar} />
      {children}
    </Svg>
  );
}

export function UseVilla({ className }: { className?: string }) {
  return (
    <UBase className={className}>
      <path d="M0 84C80 74 170 76 240 82V110H0Z" fill={C.grass} />
      <Villa x={110} base={86} s={0.78} />
      <rect x="64" y="90" width="96" height="14" rx="3" fill={C.water} />
      <path d="M78 97h20M120 99h22" stroke={C.ripple} strokeWidth="2" strokeLinecap="round" />
      <Oak x={200} base={92} h={84} />
    </UBase>
  );
}

export function UseHotel({ className }: { className?: string }) {
  return (
    <UBase className={className}>
      <path d="M0 90C80 84 170 86 240 88V110H0Z" fill={C.sandGround} />
      <rect x="62" y="24" width="116" height="68" fill="#E7CFA6" />
      <rect x="56" y="18" width="128" height="8" fill={C.roof} />
      {[0, 1, 2].map((r) =>
        [0, 1, 2, 3, 4].map((c) => (
          <path
            key={`${r}-${c}`}
            d={`M${72 + c * 21} ${48 + r * 18}v-8a5 5 0 0 1 10 0v8z`}
            fill={r === 2 && c === 2 ? C.wood : C.glow}
          />
        )),
      )}
      <path d="M30 92C28 70 32 52 28 36M196 92C198 72 194 56 200 40" stroke="#7A5A3E" strokeWidth="3" fill="none" />
      <path d="M28 36c-10-4-18 0-22 8M28 36c10-6 18-2 22 6M200 40c-10-4-18 0-22 8M200 40c10-6 18-2 22 6" stroke={C.grassDark} strokeWidth="3.5" fill="none" strokeLinecap="round" />
    </UBase>
  );
}

export function UseFarm({ className }: { className?: string }) {
  return (
    <UBase className={className}>
      <path d="M0 78C80 70 170 72 240 76V110H0Z" fill="#9FB47E" />
      {[84, 92, 100].map((y) => (
        <path key={y} d={`M0 ${y}C80 ${y - 4} 170 ${y - 3} 240 ${y}`} stroke="#8AA06B" strokeWidth="2" fill="none" />
      ))}
      <rect x="44" y="50" width="84" height="34" fill="#E7CFA6" />
      <polygon points="36,52 86,28 136,52" fill={C.roof} />
      <rect x="78" y="62" width="14" height="22" fill={C.wood} />
      <rect x="54" y="60" width="14" height="10" fill={C.glow} />
      <rect x="104" y="60" width="14" height="10" fill={C.glow} />
      <path d="M160 84c0-22 40-22 40 0z" fill="#D8B25E" />
      <path d="M166 74h28M164 80h32" stroke="#B9923F" strokeWidth="1.5" />
    </UBase>
  );
}

export function UseApartment({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 240 110" className={className}>
      <rect width="240" height="110" fill={C.sky3} />
      <rect y="62" width="240" height="22" fill={C.water} />
      <path d="M10 70h30M70 76h40M150 70h36M200 78h24" stroke={C.ripple} strokeWidth="2" strokeLinecap="round" />
      <rect y="84" width="240" height="26" fill="#E3CFA6" />
      <rect x="120" y="14" width="76" height="80" fill="#EBD7B6" />
      <rect x="116" y="10" width="84" height="6" fill={C.roofDark} />
      {[0, 1, 2, 3].map((r) => (
        <g key={r}>
          <rect x="128" y={22 + r * 18} width="20" height="10" fill={C.glow} />
          <rect x="168" y={22 + r * 18} width="20" height="10" fill={C.glow} />
          <rect x="124" y={33 + r * 18} width="68" height="3" fill={C.wood} />
        </g>
      ))}
      <path d="M60 90C58 66 62 48 58 32" stroke="#7A5A3E" strokeWidth="3" fill="none" />
      <path d="M58 32c-10-4-18 0-22 8M58 32c10-6 18-2 22 6M58 32c-2-8 2-14 8-16" stroke={C.grassDark} strokeWidth="3.5" fill="none" strokeLinecap="round" />
    </Svg>
  );
}

export function UseCaravan({ className }: { className?: string }) {
  return (
    <UBase className={className} sky={C.sky2}>
      <path d="M0 76C80 66 170 70 240 72V110H0Z" fill={C.hillMid} />
      <path d="M0 96C80 86 170 88 240 92V110H0Z" fill="#7C6A58" />
      <path d="M0 100C80 91 170 93 240 97" stroke="#E9D4B0" strokeWidth="2" strokeDasharray="10 8" fill="none" />
      <rect x="62" y="52" width="104" height="38" rx="10" fill="#F4E7D1" />
      <rect x="62" y="74" width="104" height="5" fill={C.terra} />
      <rect x="76" y="58" width="20" height="12" rx="2" fill="#9EC4BE" />
      <rect x="104" y="58" width="20" height="12" rx="2" fill="#9EC4BE" />
      <path d="M166 60h14l12 14v16h-26z" fill="#E9D9BE" />
      <path d="M170 64h9l9 10h-18z" fill="#9EC4BE" />
      <circle cx="86" cy="92" r="7" fill={C.ink} />
      <circle cx="176" cy="92" r="7" fill={C.ink} />
    </UBase>
  );
}

export function UseMulti({ className }: { className?: string }) {
  return (
    <UBase className={className}>
      <path d="M0 84C80 76 170 78 240 82V110H0Z" fill={C.grass} />
      <Villa x={52} base={88} s={0.5} />
      <Villa x={122} base={84} s={0.6} />
      <Villa x={194} base={88} s={0.5} />
      {[52, 122, 194].map((x, i) => (
        <g key={x} transform={`translate(${x} ${i === 1 ? 20 : 30})`}>
          <path d="M0 18s-9-8-9-14a9 9 0 0 1 18 0c0 6-9 14-9 14z" fill={C.terra} />
          <circle cx="0" cy="4" r="3" fill={C.paper} />
        </g>
      ))}
    </UBase>
  );
}

/* ---------------- Final call: a monsoon coastline ---------------- */

export function CoastScene({ className }: { className?: string }) {
  return (
    <Svg vb="0 0 1200 300" className={className}>
      <defs>
        <pattern id="cc-rain" width="22" height="30" patternUnits="userSpaceOnUse" patternTransform="rotate(14)">
          <line x1="6" y1="0" x2="6" y2="14" stroke="#3E4D49" strokeWidth="1.6" strokeLinecap="round" />
        </pattern>
      </defs>
      <rect width="1200" height="300" fill="#26302D" />
      <rect width="1200" height="170" fill="url(#cc-rain)" />
      <path d="M0 120C200 104 420 110 640 118C820 108 1000 112 1200 120V170H0Z" fill="#35423E" />
      <rect y="150" width="1200" height="70" fill="#2E4F4C" />
      <rect y="186" width="1200" height="34" fill="#35605B" />
      <path d="M40 166h80M220 176h120M480 164h70M640 180h110M900 170h60M300 200h90M560 206h120M120 210h60" stroke="#5B8B84" strokeWidth="3" strokeLinecap="round" />
      {/* fishing boat */}
      <path d="M420 178h86l-12 14h-62z" fill={C.wood} />
      <path d="M462 178v-34M462 146l24 26h-24" stroke="#D9C9AE" strokeWidth="2.5" fill="#B9A58C" />
      {/* beach */}
      <path d="M0 220C240 210 520 214 760 222C900 226 1000 230 1200 236V300H0Z" fill="#8C7457" />
      <path d="M0 236C200 228 480 232 720 238" stroke="#A88E6B" strokeWidth="3" fill="none" />
      {/* laterite cliff with a cottage */}
      <path d="M860 300V170C900 150 960 140 1020 144C1080 132 1140 136 1200 140V300Z" fill="#7A3119" />
      <path d="M880 300V196C930 180 1000 176 1060 182C1110 176 1160 178 1200 182V300Z" fill="#9C4A28" />
      <rect x="1010" y="104" width="70" height="40" fill="#C46A40" />
      <polygon points="1000,106 1045,80 1090,106" fill="#5E2410" />
      <rect x="1026" y="116" width="14" height="14" fill="#F3C875" />
      <rect x="1052" y="118" width="12" height="26" fill="#F3C875" />
      {/* coconut palms */}
      {[
        { x: 140, b: 236, lean: 26 },
        { x: 190, b: 232, lean: -18 },
        { x: 950, b: 160, lean: -30 },
        { x: 1140, b: 150, lean: 22 },
      ].map((p) => (
        <g key={p.x}>
          <path d={`M${p.x} ${p.b}C${p.x + p.lean * 0.3} ${p.b - 60} ${p.x + p.lean * 0.8} ${p.b - 100} ${p.x + p.lean} ${p.b - 130}`} stroke="#5A4231" strokeWidth="6" fill="none" strokeLinecap="round" />
          <path
            d={`M${p.x + p.lean} ${p.b - 130}c-24-10-44-2-56 16M${p.x + p.lean} ${p.b - 130}c24-12 46-4 58 14M${p.x + p.lean} ${p.b - 130}c-10-20-28-26-44-22M${p.x + p.lean} ${p.b - 130}c12-20 30-24 46-18M${p.x + p.lean} ${p.b - 130}c0-16 4-26 10-32`}
            stroke="#3B5A45"
            strokeWidth="6"
            fill="none"
            strokeLinecap="round"
          />
        </g>
      ))}
    </Svg>
  );
}
