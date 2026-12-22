// Original, small-size illustrations shared by the plugin browser and iOS.
// Run node scripts/render-skill-icons.mjs to regenerate the bundled PNGs.
import sharp from 'sharp';

const art = {
 journal: ['#e0f1e7', `
  <g transform="rotate(-9 24 24)">
   <rect x="10" y="7" width="27" height="34" rx="4" fill="#215441"/>
   <rect x="12" y="32" width="24" height="7" rx="2" fill="#fff9e7"/>
   <rect x="10" y="6" width="27" height="30" rx="4" fill="#438667"/>
   <path d="M16 6v30" stroke="#265f4d" stroke-width="2"/>
   <path d="M21 21l4 4 7-9" stroke="white" stroke-width="3" fill="none"/>
   <path d="M26 37h6v7l-3-2-3 2z" fill="#eda648"/>
  </g>`],
 enrich: ['#e1effc', `
  <rect x="8" y="10" width="25" height="29" rx="3" transform="rotate(-12 20 24)" fill="#4b80bd"/>
  <g transform="rotate(6 24 24)">
   <rect x="14" y="10" width="23" height="30" rx="3" fill="#fff" stroke="#8cafd4" stroke-width="1.5"/>
   <path d="M19 21h7m-7 6h13m-13 6h9" stroke="#32659b" stroke-width="2.5"/>
  </g>
  <path d="M35 3Q36 12 45 13Q36 14 35 23Q34 14 25 13Q34 12 35 3Z" fill="#f3a436" stroke="#fff4ce" stroke-width="1"/>`],
 audio: ['#ffe8db', `
  <path d="M7 22v5m6-11v16m6-22v27m6-23v13m6-9v4m6-8v7" fill="none" stroke="#d6673e" stroke-width="3.8"/>
  <circle cx="34" cy="33" r="10" fill="#9b3d29" stroke="#ffe8db" stroke-width="2"/>
  <path d="M30 33l3 3 5-6" fill="none" stroke="white" stroke-width="2.5"/>`],
 polish: ['#eee9fc', `
  <path d="M8 9h26a4 4 0 0 1 4 4v17a4 4 0 0 1-4 4H19l-8 6v-6H9a4 4 0 0 1-4-4V13a4 4 0 0 1 3-4" fill="#8070bd"/>
  <path d="M12 16h18m-18 6h13m-13 6h8" stroke="white" stroke-width="2.5"/>
  <g transform="rotate(38 34 29)">
   <rect x="30" y="14" width="8" height="25" rx="2" fill="#ffba55" stroke="#55447b" stroke-width="1.5"/>
   <path d="M30 35h8l-4 9z" fill="#fff6e1" stroke="#55447b" stroke-width="1.5"/>
   <path d="M31 19h6" stroke="#65468a" stroke-width="2"/>
  </g>`],
 clarity: ['#dbf4f0', `
  <path d="M7 19L15 9h18l8 10-17 21z" fill="#1b7878"/>
  <path d="M7 19L15 9h18l8 10z" fill="#56bfb0"/>
  <path d="M15 9h18l-9 10z" fill="#b1ecda"/>
  <path d="M7 19h12l5 21z" fill="#40a49b"/>
  <path d="M19 19h11l-6 21z" fill="#74d4c1"/>
  <path d="M35 2Q36 11 44 12Q36 13 35 22Q34 13 26 12Q34 11 35 2" fill="white"/>`],
 writer: ['#fff0d5', `
  <path d="M11 34Q10 12 39 6Q40 15 35 22L29 23L33 25Q26 34 11 34" fill="#253f54"/>
  <path d="M11 34Q10 12 39 6L24 21L19 26Z" fill="#537b92"/>
  <path d="M8 40Q18 24 32 14" fill="none" stroke="#ce8734" stroke-width="2.4"/>
  <path d="M17 40h22" stroke="#253f54" stroke-width="2.5"/>`],
};
for(const [key,[color,drawing]] of Object.entries(art)){
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 48 48" stroke-linejoin="round" stroke-linecap="round">
  <rect width="48" height="48" fill="${color}"/>${drawing}</svg>`;
 await sharp(Buffer.from(svg)).png().toFile(new URL(`../apps/ios/Resources/ConnectApps/skill-${key}.png`,import.meta.url).pathname);
}
