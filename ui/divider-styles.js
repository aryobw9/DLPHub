/* DeadlockPersian — 90 High-Fidelity Zero-Stretch Vector Divider Styles (B01-B30, C01-C30, F01-F30) */
(() => {
  'use strict';
  const G = 'rgba(214,193,148,';
  const C = 'rgba(204,154,112,';
  const S = 'rgba(182,190,210,';

  const B_LIST = [

  ['B01', 'Triple Brass Diamond', 'RANKED',
    `height:7px;border-top:1px solid ${G}0.32);border-bottom:1px solid ${G}0.32);background:linear-gradient(180deg,transparent 2px,${G}0.58) 2px,${G}0.58) 3px,transparent 3px)`,
    `<svg class="cap" width="22" height="14" viewBox="0 0 22 14" fill="none"><path d="M0 7H6M0 3.5H4M0 10.5H4" stroke="${G}0.45)" stroke-width="1"/><polygon points="9,3 13,7 9,11 5,7" stroke="${G}0.7)" stroke-width="1"/><polygon points="16,2 21,7 16,12 11,7" fill="${G}0.88)"/></svg>`],
  ['B02', 'Art-Deco Fan & Spire', 'WELCOME',
    `height:5px;border-top:1px solid ${G}0.28);border-bottom:1px solid ${G}0.28);background:linear-gradient(90deg,transparent,${G}0.12))`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M1 12L9 7L1 2M6 12L14 7L6 2M11 11L18 7L11 3" stroke="${G}0.62)" stroke-width="1"/><polygon points="19,4 23,7 19,10 15,7" fill="${G}0.9)"/></svg>`],
  ['B03', 'Noir Keystone Arch', 'STANDARD',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.55))`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 7H22M6 3H14L17 7L14 11H6" stroke="${G}0.55)" stroke-width="1"/><polygon points="10,4.5 14,7 10,9.5 6,7" fill="${G}0.82)"/><rect x="19" y="5" width="4" height="4" transform="rotate(45 21 7)" fill="${G}0.9)"/></svg>`],
  ['B04', 'Twin Gilded Lances', 'ADMIN',
    `height:3px;border-top:1px solid ${G}0.42);border-bottom:1px solid ${G}0.2)`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 5H18L23 7L18 9H0" stroke="${G}0.65)" stroke-width="1"/><path d="M8 2L14 7L8 12" stroke="${G}0.48)" stroke-width="1"/><polygon points="15,4.5 22,7 15,9.5 17,7" fill="${G}0.95)"/></svg>`],
  ['B05', 'Stepped Ziggurat Rail', 'HIGH RANK',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.38))`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 7H6V4H12V2H18L24 7L18 12V10H12V7" stroke="${G}0.62)" stroke-width="1"/><polygon points="17,4 22,7 17,10 14,7" fill="${G}0.85)"/></svg>`],
  ['B06', 'Antique Sunburst Crest', 'TOURNAMENT',
    `height:5px;border-bottom:1px solid ${G}0.36);border-top:1px solid ${G}0.16)`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M2 7H22M10 1L14 7L10 13M14 2L18 7L14 12M6 3L10 7L6 11" stroke="${G}0.55)" stroke-width="0.95"/><polygon points="19,3.5 23,7 19,10.5 15,7" fill="${G}0.92)"/></svg>`],
  ['B07', 'Nested Lozenge Filigree', 'RANKED',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.48))`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><polygon points="6,3 11,7 6,11 1,7" stroke="${G}0.55)" stroke-width="1"/><polygon points="14,1.5 22,7 14,12.5 6,7" stroke="${G}0.78)" stroke-width="1"/><polygon points="14,4.5 18,7 14,9.5 10,7" fill="${G}0.95)"/><rect x="23" y="5.5" width="3" height="3" fill="${G}0.85)"/></svg>`],
  ['B08', 'Brass Double-Pillar', 'LOBBIES',
    `height:7px;border-top:1px solid ${G}0.35);border-bottom:1px solid ${G}0.35)`,
    `<svg class="cap" width="20" height="14" viewBox="0 0 20 14" fill="none"><rect x="2" y="2" width="2" height="10" fill="${G}0.45)"/><rect x="6" y="1" width="2" height="12" fill="${G}0.7)"/><path d="M10 7H18" stroke="${G}0.6)" stroke-width="1.2"/><polygon points="15,3.5 19,7 15,10.5 12,7" fill="${G}0.95)"/></svg>`],
  ['B09', 'Occult Compass Star', 'VIP LOUNGE',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.42))`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 7H10" stroke="${G}0.45)" stroke-width="1"/><polygon points="16,0.5 18,5 22.5,7 18,9 16,13.5 14,9 9.5,7 14,5" fill="${G}0.88)"/><polygon points="16,4.5 17.5,7 16,9.5 14.5,7" fill="#121318"/></svg>`],
  ['B10', 'Split Copper Chevron', 'MID RANK',
    `height:3px;border-top:1px solid rgba(208,148,108,0.45);border-bottom:1px solid rgba(208,148,108,0.2)`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M1 2L6 7L1 12M6 2L11 7L6 12" stroke="rgba(208,148,108,0.65)" stroke-width="1.2"/><polygon points="16,2.5 22,7 16,11.5 12,7" fill="rgba(208,148,108,0.9)"/></svg>`],
  ['B11', 'Deco Beveled Frame', 'COMMUNITY',
    `height:9px;border-top:1px solid ${G}0.28);border-bottom:1px solid ${G}0.28);background:linear-gradient(90deg,transparent,${G}0.06))`,
    `<svg class="cap" width="20" height="14" viewBox="0 0 20 14" fill="none"><path d="M0 2.5H12L17 7L12 11.5H0" stroke="${G}0.55)" stroke-width="1"/><path d="M4 4.5H11L13.5 7L11 9.5H4" stroke="${G}0.38)" stroke-width="0.9"/><rect x="16.5" y="5.5" width="3" height="3" transform="rotate(45 18 7)" fill="${G}0.9)"/></svg>`],
  ['B12', 'Ritual Dagger Tip', 'TRY HARD',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.55))`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 7H14M6 2V12" stroke="${G}0.5)" stroke-width="1.1"/><polygon points="10,4.5 25,7 10,9.5 12,7" fill="${G}0.9)"/></svg>`],
  ['B13', 'Triple-Step Crown Rail', 'OWNER',
    `height:5px;border-top:1px solid ${G}0.5);border-bottom:1px solid ${G}0.18)`,
    `<svg class="cap" width="22" height="14" viewBox="0 0 22 14" fill="none"><path d="M0 3H10V11H0M4 7H18" stroke="${G}0.55)" stroke-width="1"/><polygon points="13,2 17,5 21,7 17,9 13,12 15,7" fill="${G}0.92)"/></svg>`],
  ['B14', 'Gilded Ladder Spine', 'STANDARD',
    `height:5px;background:repeating-linear-gradient(90deg,${G}0.32) 0 1px,transparent 1px 6px);border-top:1px solid ${G}0.28);border-bottom:1px solid ${G}0.28)`,
    `<svg class="cap" width="18" height="14" viewBox="0 0 18 14" fill="none"><polygon points="8,2 16,7 8,12 2,7" fill="${G}0.88)"/><polygon points="8,5 12,7 8,9 5.5,7" fill="#121318"/></svg>`],
  ['B15', 'Lantern Prism Crest', 'EVENTS',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.48))`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><polygon points="6,4 9,7 6,10 3,7" fill="${G}0.52)"/><path d="M10 7H13" stroke="${G}0.6)" stroke-width="1"/><polygon points="17,1.5 22,5 22,9 17,12.5 12,9 12,5" stroke="${G}0.78)" stroke-width="1.1"/><polygon points="17,4.5 19.5,7 17,9.5 14.5,7" fill="${G}0.95)"/></svg>`],
  ['B16', 'Pale Gold Chevron Trio', 'LOW RANK',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.32))`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M1 3L5 7L1 11" stroke="${G}0.35)" stroke-width="1.2"/><path d="M6.5 2.5L11 7L6.5 11.5" stroke="${G}0.62)" stroke-width="1.2"/><path d="M12.5 2L17.5 7L12.5 12" stroke="${G}0.92)" stroke-width="1.4"/><rect x="20" y="5.5" width="3" height="3" transform="rotate(45 21.5 7)" fill="${G}0.95)"/></svg>`],
  ['B17', 'Bronze Mitered Wings', 'OTHER',
    `height:7px;background:linear-gradient(90deg,transparent,rgba(198,170,122,0.16));border-top:1px solid rgba(198,170,122,0.45)`,
    `<svg class="cap" width="22" height="14" viewBox="0 0 22 14" fill="none"><path d="M0 3.5H12L21 10.5H8Z" fill="rgba(198,170,122,0.22)" stroke="rgba(198,170,122,0.68)" stroke-width="0.9"/><rect x="15" y="2" width="4" height="4" transform="rotate(45 17 4)" fill="rgba(214,193,148,0.92)"/></svg>`],
  ['B18', 'Grand Deco Medallion', 'INFO',
    `height:9px;border-top:1px solid ${G}0.35);border-bottom:1px solid ${G}0.35)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 4H10M0 10H10M8 2L12 7L8 12" stroke="${G}0.58)" stroke-width="1"/><polygon points="18,1 25,7 18,13 11,7" stroke="${G}0.85)" stroke-width="1.1"/><polygon points="18,4 21.5,7 18,10 14.5,7" fill="${G}0.95)"/></svg>`],
  ['B19', 'Cathedral Lancet Fan', 'RANKED',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.5))`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><path d="M0 7H14M6 12L14 7L6 2M10 12L19 7L10 2" stroke="${G}0.48)" stroke-width="0.95"/><polygon points="20,1.5 27,7 20,12.5 16,7" stroke="${G}0.85)" stroke-width="1"/><rect x="19" y="5.5" width="3" height="3" transform="rotate(45 20.5 7)" fill="${G}0.95)"/></svg>`],
  ['B20', 'Gilded Hourglass Knot', 'ADMIN',
    `height:5px;border-top:1px solid ${G}0.3);border-bottom:1px solid ${G}0.3)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><polygon points="2,2 10,7 2,12" stroke="${G}0.55)" stroke-width="1"/><polygon points="18,2 10,7 18,12" stroke="${G}0.75)" stroke-width="1"/><polygon points="21,3.5 25,7 21,10.5 18,7" fill="${G}0.95)"/></svg>`],
  ['B21', 'Obsidian & Gold Arrow', 'TRY HARD',
    `height:3px;border-top:1px solid ${G}0.48);border-bottom:1px solid ${G}0.16)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><path d="M0 7H22M12 2L18 7L12 12" stroke="${G}0.58)" stroke-width="1.1"/><polygon points="18,3 27,7 18,11 21,7" fill="${G}0.28)" stroke="${G}0.92)" stroke-width="1"/><rect x="20" y="6" width="2" height="2" fill="${G}1)"/></svg>`],
  ['B22', 'Art-Deco Chrysler Step', 'STANDARD',
    `height:7px;border-top:1px solid ${G}0.25);border-bottom:1px solid ${G}0.25);background:linear-gradient(180deg,transparent 2px,${G}0.42) 2px,${G}0.42) 3px,transparent 3px)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><path d="M0 1H6V3H12V5H19L24 7L19 9H12V11H6V13H0" stroke="${G}0.62)" stroke-width="1"/><polygon points="19,5 26,7 19,9" fill="${G}0.92)"/></svg>`],
  ['B23', 'Triple-Spear Brass Crest', 'HIGH RANK',
    `height:1px;background:linear-gradient(90deg,transparent,${G}0.42))`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 3H15M0 7H24M0 11H15" stroke="${G}0.5)" stroke-width="1"/><polygon points="14,1.5 19,3 14,4.5" fill="${G}0.65)"/><polygon points="19,4.5 26,7 19,9.5" fill="${G}0.95)"/><polygon points="14,9.5 19,11 14,12.5" fill="${G}0.65)"/></svg>`],
  ['B24', 'Antique Keyblade Bit', 'WELCOME',
    `height:5px;border-top:1px solid ${G}0.38);background:repeating-linear-gradient(90deg,${G}0.32) 0 2px,transparent 2px 7px)`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><rect x="0" y="3" width="3" height="8" fill="${G}0.5)"/><path d="M5 7H22M10 3V11M14 4.5V9.5" stroke="${G}0.78)" stroke-width="1.2"/><polygon points="19,4 23,7 19,10" fill="${G}0.95)"/></svg>`],
  ['B25', 'Copper Astrolabe Fin', 'MID RANK',
    `height:1px;background:linear-gradient(90deg,transparent,${C}0.52))`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 7H14M8 2L14 7L8 12M14 2L20 7L14 12" stroke="${C}0.58)" stroke-width="1"/><polygon points="21,2 25,7 21,12 17,7" fill="${C}0.9)"/><rect x="1" y="5.5" width="3" height="3" fill="${C}0.55)"/></svg>`],
  ['B26', 'Twin-Diamond Gate', 'LOBBIES',
    `height:7px;border-top:1px solid ${G}0.28);border-bottom:1px solid ${G}0.28)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><rect x="0" y="1.5" width="2" height="11" fill="${G}0.45)"/><polygon points="9,2.5 14,7 9,11.5 4,7" stroke="${G}0.65)" stroke-width="1"/><polygon points="19,1.5 25,7 19,12.5 13,7" fill="${G}0.9)"/><polygon points="19,4.5 21.8,7 19,9.5 16.2,7" fill="#121318"/></svg>`],
  ['B27', 'Masonic Square Finial', 'OWNER',
    `height:3px;border-top:1px solid ${G}0.5);border-bottom:1px solid ${G}0.22)`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 7H18M5 2L11 7L5 12" stroke="${G}0.55)" stroke-width="1.1"/><rect x="11" y="3" width="8" height="8" transform="rotate(45 15 7)" stroke="${G}0.85)" stroke-width="1"/><rect x="13.5" y="5.5" width="3" height="3" transform="rotate(45 15 7)" fill="${G}1)"/></svg>`],
  ['B28', 'Deco Scallop Chevrons', 'EVENTS',
    `height:1px;background:repeating-linear-gradient(90deg,${G}0.38) 0 4px,transparent 4px 8px)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><polygon points="0,3 5,7 0,11 2,7" fill="${G}0.38)"/><polygon points="6,2.5 12,7 6,11.5 8.5,7" fill="${G}0.62)"/><polygon points="13,2 20,7 13,12 16,7" fill="${G}0.88)"/><polygon points="22,4 27,7 22,10 20,7" fill="${G}1)"/></svg>`],
  ['B29', 'Noir Scepter Crest', 'VIP LOUNGE',
    `height:5px;border-top:1px solid ${G}0.24);border-bottom:1px solid ${G}0.42)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><path d="M0 7H22" stroke="${G}0.55)" stroke-width="1.1"/><polygon points="8,4 12,7 8,10 5,7" fill="${G}0.62)"/><path d="M14 2L20 7L14 12" stroke="${G}0.82)" stroke-width="1.1"/><polygon points="22,2 27,7 22,12 18,7" fill="${G}0.95)"/><polygon points="22,5 24,7 22,9 20,7" fill="#121318"/></svg>`],
  ['B30', 'Imperial Brass Crown', 'COMMUNITY',
    `height:9px;border-top:1px solid ${G}0.28);border-bottom:1px solid ${G}0.28);background:linear-gradient(180deg,transparent 3px,${G}0.45) 3px,${G}0.45) 4px,transparent 4px)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 2H8L13 7L8 12H0" stroke="${G}0.55)" stroke-width="1"/><polygon points="17,1 21,5 25,7 21,9 17,13 13,9 15,7 13,5" fill="${G}0.92)"/><rect x="16" y="5.5" width="3" height="3" transform="rotate(45 17.5 7)" fill="#121318"/></svg>`],
  ];
  const C_IDX_LIST = [

  ['C01', 'Solid Index + 4-Hash', 'STANDARD', '01', '#e2e5ed', '#0c0d10',
    'height:1px;background:#313646',
    `<svg class="cap" width="22" height="10" viewBox="0 0 22 10" fill="none"><path d="M4 1L1 9M9 1L6 9M14 1L11 9M19 1L16 9" stroke="#5a6278" stroke-width="1.3"/></svg>`],
  ['C02', 'Chamfer Index + Dual Rail', 'RANKED', '02', '#d6dae4', '#0c0d10',
    'height:4px;border-top:1px solid #3c4254;border-bottom:1px solid #262a36',
    `<svg class="cap" width="24" height="12" viewBox="0 0 24 12" fill="none"><rect x="1" y="4" width="6" height="4" fill="#464d61"/><rect x="10" y="4" width="4" height="4" fill="#68718a"/><rect x="17" y="4" width="4" height="4" fill="#b4bacb"/></svg>`],
  ['C03', 'Signal Ramp Telemetry', 'HIGH RANK', '03', '#f3f4f6', '#0c0d10',
    'height:1px;background:#2d3240',
    `<svg class="cap" width="26" height="12" viewBox="0 0 26 12" fill="none"><rect x="1" y="8" width="3" height="3" fill="#3f4659"/><rect x="6" y="6" width="3" height="5" fill="#58617a"/><rect x="11" y="4" width="3" height="7" fill="#7c86a3"/><rect x="16" y="2" width="3" height="9" fill="#b0b8cc"/><rect x="21" y="1" width="3" height="10" fill="#eef0f5"/></svg>`],
  ['C04', 'Hollow Tag + Caliper', 'MID RANK', '04', 'transparent', '#d4d9e5',
    'height:1px;background:repeating-linear-gradient(90deg,#383f52 0 5px,transparent 5px 8px)',
    `<svg class="cap" width="20" height="12" viewBox="0 0 20 12" fill="none"><path d="M0 6H18M6 2V10M12 3.5V8.5M18 1.5V10.5" stroke="#6c758f" stroke-width="1.2"/></svg>`,
    'border:1px solid #484f63;'],
  ['C05', 'Accent Tip Broadcast', 'ADMIN', '05', '#e5c07b', '#0c0d10',
    'height:1px;background:linear-gradient(90deg,rgba(229,192,123,0.45),#2d3240)',
    `<svg class="cap" width="22" height="10" viewBox="0 0 22 10" fill="none"><polygon points="0,2 6,2 3,8 0,8" fill="#525a70"/><polygon points="8,2 14,2 11,8 5,8" fill="#8b94ab"/><polygon points="16,2 22,2 19,8 13,8" fill="#e5c07b"/></svg>`],
  ['C06', 'Vernier Tick Ruler', 'LOBBIES', '06', '#cfd4e0', '#0c0d10',
    'height:6px;background:repeating-linear-gradient(90deg,#3e4457 0 1px,transparent 1px 5px);border-bottom:1px solid #2c313f',
    `<svg class="cap" width="16" height="12" viewBox="0 0 16 12" fill="none"><path d="M0 6H14M14 2V10" stroke="#9aa3b8" stroke-width="1.4"/><rect x="8" y="4" width="3" height="4" fill="#d5dae6"/></svg>`],
  ['C07', 'Barcode Tail HUD', 'WELCOME', '07', '#eceff5', '#0c0d10',
    'height:1px;background:#292e3b',
    `<svg class="cap" width="30" height="12" viewBox="0 0 30 12" fill="none"><rect x="0" y="2" width="1.5" height="8" fill="#444b5e"/><rect x="3" y="2" width="3" height="8" fill="#59627a"/><rect x="8" y="2" width="1" height="8" fill="#444b5e"/><rect x="11" y="2" width="2" height="8" fill="#77819c"/><rect x="15" y="2" width="4" height="8" fill="#9ea7bd"/><rect x="21" y="2" width="1.5" height="8" fill="#6b748c"/><rect x="25" y="2" width="3.5" height="8" fill="#dfe3ec"/></svg>`],
  ['C08', 'Split Chevron Telemetry', 'LOW RANK', '08', '#2a2f3d', '#e4e7ef',
    'height:1px;background:#323748',
    `<svg class="cap" width="24" height="10" viewBox="0 0 24 10" fill="none"><path d="M1 1L6 5L1 9M7 1L12 5L7 9M13 1L18 5L13 9" stroke="#7c859e" stroke-width="1.4"/><rect x="20" y="3" width="3" height="4" fill="#cfd5e4"/></svg>`,
    'border:1px solid #495066;'],
  ['C09', 'Live Green Node Rail', 'VOICE', '09', '#23a55a', '#052e16',
    'height:1px;background:linear-gradient(90deg,rgba(35,165,90,0.45),#2d3240)',
    `<svg class="cap" width="20" height="10" viewBox="0 0 20 10" fill="none"><rect x="0" y="3" width="4" height="4" fill="#23a55a"/><path d="M6 5H19M15 2L19 5L15 8" stroke="#6f788f" stroke-width="1.2"/></svg>`],
  ['C10', 'Timecode Bracket End', 'MATCH', '10', '#d8dce6', '#0c0d10',
    'height:3px;border-top:1px solid #353b4d;border-bottom:1px solid #222630',
    `<svg class="cap" width="24" height="12" viewBox="0 0 24 12" fill="none"><path d="M4 2H1V10H4M20 2H23V10H20" stroke="#727b94" stroke-width="1.3"/><rect x="7" y="4.5" width="3" height="3" fill="#b7bece"/><rect x="14" y="4.5" width="3" height="3" fill="#b7bece"/></svg>`],
  ['C11', 'Dual-Track Offset Index', 'TRY HARD', '11', '#f3f4f6', '#0c0d10',
    'height:5px;border-top:1px solid #404759;border-bottom:1px solid #292e3b',
    `<svg class="cap" width="22" height="12" viewBox="0 0 22 12" fill="none"><polygon points="0,1 8,1 5,5 0,5" fill="#4f576d"/><polygon points="7,7 15,7 12,11 4,11" fill="#7c869f"/><polygon points="14,1 22,1 19,5 11,5" fill="#d8dce8"/></svg>`],
  ['C12', 'Slashed Plate + Notch', 'CUSTOM', '12', '#1c202a', '#e8ecf5',
    'height:1px;background:#343a4b',
    `<svg class="cap" width="24" height="12" viewBox="0 0 24 12" fill="none"><path d="M0 6H12L15 2H24" stroke="#6c758f" stroke-width="1.2"/><rect x="18" y="6" width="5" height="3" fill="#aeb6ca"/></svg>`,
    'border-left:2px solid #e2e5ed;border-top:1px solid #353b4d;border-right:1px solid #353b4d;border-bottom:1px solid #353b4d;'],
  ['C13', 'Crosshair Terminus', 'SUPPORT', '13', '#cfd4e0', '#0c0d10',
    'height:1px;background:#2f3444',
    `<svg class="cap" width="20" height="12" viewBox="0 0 20 12" fill="none"><path d="M0 6H18M12 1V11M8 4H16M8 8H16" stroke="#7d869e" stroke-width="1"/><rect x="10.5" y="4.5" width="3" height="3" fill="#eceff5"/></svg>`],
  ['C14', 'Segmented Progress Bar', 'EVENTS', '14', '#d8dce6', '#0c0d10',
    'height:1px;background:#262b38',
    `<svg class="cap" width="32" height="10" viewBox="0 0 32 10" fill="none"><rect x="0" y="3" width="6" height="4" fill="#e5e8f0"/><rect x="8" y="3" width="6" height="4" fill="#a2abc0"/><rect x="16" y="3" width="6" height="4" fill="#5e677e"/><rect x="24" y="3" width="6" height="4" fill="#323848"/></svg>`],
  ['C15', 'Red Live Broadcast', 'SCRIMS', '15', '#e0484a', '#fff',
    'height:1px;background:linear-gradient(90deg,rgba(224,72,74,0.5),#2d3240)',
    `<svg class="cap" width="22" height="10" viewBox="0 0 22 10" fill="none"><path d="M2 1L0 5L2 9M7 1L5 5L7 9M12 1L10 5L12 9" stroke="#e0484a" stroke-width="1.3"/><rect x="16" y="3" width="4" height="4" fill="#e0484a"/></svg>`],
  ['C16', 'Dashed Telemetry Tail', 'OTHER', '16', '#33394a', '#f0f2f7',
    'height:1px;background:repeating-linear-gradient(90deg,#525a70 0 8px,transparent 8px 11px)',
    `<svg class="cap" width="18" height="10" viewBox="0 0 18 10" fill="none"><path d="M0 5H8L11 2H18M11 8H18" stroke="#858fa8" stroke-width="1.1"/></svg>`],
  ['C17', 'Stacked Micro-Meter', 'RANKED', '17', '#eceff5', '#0c0d10',
    'height:1px;background:#2b303e',
    `<svg class="cap" width="26" height="12" viewBox="0 0 26 12" fill="none"><path d="M0 2H26M0 6H18M0 10H10" stroke="#5b647b" stroke-width="1.4"/><rect x="21" y="5" width="5" height="2" fill="#e6e9f2"/></svg>`],
  ['C18', 'Twin-Cut Index Rail', 'INFO', '18', '#0c0d10', '#e8ecf4',
    'height:5px;background:repeating-linear-gradient(-45deg,#353b4d 0 2px,transparent 2px 6px);border-top:1px solid #2b303d;border-bottom:1px solid #2b303d',
    `<svg class="cap" width="16" height="12" viewBox="0 0 16 12" fill="none"><path d="M0 2L4 6L0 10M6 2L10 6L6 10M12 2L16 6L12 10" stroke="#8a93ab" stroke-width="1.3"/></svg>`,
    'border:1px solid #59627a;'],
  ];
  const C_CLEAN_LIST = [

  ['C19', 'C01 Clean · No Box', 'STANDARD',
    'height:1px;background:#313646',
    `<svg class="cap" width="22" height="10" viewBox="0 0 22 10" fill="none"><path d="M4 1L1 9M9 1L6 9M14 1L11 9M19 1L16 9" stroke="#646d85" stroke-width="1.3"/></svg>`],
  ['C20', 'Clean Double-Tick Tail', 'RANKED',
    'height:4px;border-top:1px solid #3c4254;border-bottom:1px solid #242834',
    `<svg class="cap" width="26" height="12" viewBox="0 0 26 12" fill="none"><path d="M2 2V10M6 4V8M10 2V10M14 4V8M18 1.5V10.5M22 3.5V8.5" stroke="#7d86a0" stroke-width="1.2"/></svg>`],
  ['C21', 'HUD Equalizer Step', 'HIGH RANK',
    'height:1px;background:#2d3240',
    `<svg class="cap" width="28" height="12" viewBox="0 0 28 12" fill="none"><rect x="0" y="8" width="2.5" height="3" fill="#3a4154"/><rect x="4.5" y="6" width="2.5" height="5" fill="#4f5870"/><rect x="9" y="3" width="2.5" height="8" fill="#6f7994"/><rect x="13.5" y="5" width="2.5" height="6" fill="#8b94ad"/><rect x="18" y="2" width="2.5" height="9" fill="#b7bece"/><rect x="22.5" y="4" width="2.5" height="7" fill="#eef0f5"/></svg>`],
  ['C22', 'Notched Scope Rail', 'MID RANK',
    'height:1px;background:repeating-linear-gradient(90deg,#3f4659 0 6px,transparent 6px 9px)',
    `<svg class="cap" width="24" height="12" viewBox="0 0 24 12" fill="none"><path d="M0 6H20M14 2L18 6L14 10M20 2V10" stroke="#9099b0" stroke-width="1.2"/><rect x="21" y="4.5" width="2.5" height="3" fill="#e2e5ed"/></svg>`],
  ['C23', 'Brass-Tipped Telemetry', 'ADMIN',
    `height:1px;background:linear-gradient(90deg,#2d3240,${G}0.62))`,
    `<svg class="cap" width="24" height="10" viewBox="0 0 24 10" fill="none"><polygon points="0,2 5,2 2.5,8 0,8" fill="#444c61"/><polygon points="7,2 12,2 9.5,8 4.5,8" fill="#77819b"/><polygon points="14,2 20,2 17.5,8 11.5,8" fill="${G}0.92)"/></svg>`],
  ['C24', 'Diagonal Hazard Hatch', 'TRY HARD',
    'height:1px;background:#313646',
    `<svg class="cap" width="20" height="12" viewBox="0 0 20 12" fill="none"><polygon points="0,2 12,2 18,10 6,10" fill="rgba(224,72,74,0.22)" stroke="#e0484a" stroke-width="1"/></svg>`],
  ['C25', 'Dual Tapered Track', 'LOW RANK',
    'height:5px;border-top:1px solid #353c4f;border-bottom:1px solid #20242e;background:linear-gradient(90deg,#252936,transparent)',
    `<svg class="cap" width="28" height="12" viewBox="0 0 28 12" fill="none"><path d="M0 3H18L24 6L18 9H0" stroke="#626b82" stroke-width="1.1"/><rect x="24" y="4.5" width="3" height="3" fill="#d5dae6"/></svg>`],
  ['C26', 'Cadence Block Tail', 'LOBBIES',
    'height:1px;background:#2b303f',
    `<svg class="cap" width="32" height="10" viewBox="0 0 32 10" fill="none"><rect x="0" y="3" width="12" height="4" fill="#32384a"/><rect x="14" y="3" width="6" height="4" fill="#5b647c"/><rect x="22" y="3" width="3" height="4" fill="#929bb3"/><rect x="27" y="3" width="3" height="4" fill="#eef0f5"/></svg>`],
  ['C27', 'Emerald Status Fin', 'VOICE',
    'height:1px;background:linear-gradient(90deg,#2d3240,rgba(35,165,90,0.65))',
    `<svg class="cap" width="24" height="10" viewBox="0 0 24 10" fill="none"><path d="M0 5H10M14 2L11 5L14 8M18 2L15 5L18 8" stroke="#5c667e" stroke-width="1.2"/><rect x="20" y="3" width="4" height="4" rx="1" fill="#23a55a"/></svg>`],
  ['C28', 'Frame Corner Rail', 'WELCOME',
    'height:1px;background:#343a4c',
    `<svg class="cap" width="24" height="12" viewBox="0 0 24 12" fill="none"><path d="M0 6H10L13 2H23V10H16" stroke="#7d86a0" stroke-width="1.1"/><rect x="17" y="4.5" width="3" height="3" fill="#dde1eb"/></svg>`],
  ['C29', 'Triple Offset Slashes', 'EVENTS',
    'height:3px;border-top:1px solid #3c4254;border-bottom:1px solid #262b38',
    `<svg class="cap" width="28" height="12" viewBox="0 0 28 12" fill="none"><path d="M3 1L0 11M7 1L4 11" stroke="#474f64" stroke-width="1.2"/><path d="M13 1L10 11M17 1L14 11" stroke="#7c859e" stroke-width="1.2"/><path d="M23 1L20 11M27 1L24 11" stroke="#e2e5ed" stroke-width="1.3"/></svg>`],
  ['C30', 'Telemetry Square Wave', 'OTHER',
    'height:1px;background:#2e3342',
    `<svg class="cap" width="30" height="12" viewBox="0 0 30 12" fill="none"><path d="M0 6H5V2H10V10H15V3H20V9H25V6H30" stroke="#858fa8" stroke-width="1.15"/><rect x="27" y="4.5" width="3" height="3" fill="#f3f4f6"/></svg>`],
  ];
  const F_LIST = [

  ['F01', 'Twin-Blade Spear', 'STANDARD',
    `height:5px;border-top:1px solid #2e3342;border-bottom:1px solid #2e3342`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 4H12L18 7L12 10H0" stroke="#474f64" stroke-width="1.1"/><path d="M4 7H17" stroke="#8a93ab" stroke-width="1.2"/><polygon points="15,4 23,7 15,10 17,7" fill="#d8dce8"/></svg>`],
  ['F02', 'Split Halberd Wing', 'RANKED',
    `height:7px;border-top:1px solid #2b303e;border-bottom:1px solid #2b303e;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.04))`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 2H10L16 5.5H24L18 7L24 8.5H16L10 12H0" stroke="#535c73" stroke-width="1"/><polygon points="14,5 25,7 14,9 16,7" fill="#e2e6f0"/></svg>`],
  ['F03', 'Triple Katana Edge', 'TRY HARD',
    `height:1px;background:linear-gradient(90deg,transparent,#656e85)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 3H16L22 5.5H4" stroke="#3f4659" stroke-width="1"/><path d="M2 7H25" stroke="#b9c0d4" stroke-width="1.3"/><path d="M0 11H16L22 8.5H4" stroke="#3f4659" stroke-width="1"/><polygon points="21,4.5 26,7 21,9.5" fill="#f0f2f7"/></svg>`],
  ['F04', 'Hollow Arrowhead', 'HIGH RANK',
    `height:3px;border-top:1px solid #3c4355;border-bottom:1px solid #222631`,
    `<svg class="cap" width="22" height="14" viewBox="0 0 22 14" fill="none"><polygon points="6,2.5 20,7 6,11.5 10,7" stroke="#b0b8cc" stroke-width="1.2"/><rect x="0" y="5.5" width="6" height="3" fill="#4f586e"/></svg>`],
  ['F05', 'Mitered Steel Chevron', 'MID RANK',
    `height:5px;border-top:1px solid #353b4d;border-bottom:1px solid #353b4d`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><polygon points="0,2 6,2 12,7 6,12 0,12 6,7" fill="#323848"/><polygon points="8,2 13,2 19,7 13,12 8,12 14,7" fill="#68728c"/><polygon points="16,3.5 19,3.5 23,7 19,10.5 16,10.5 20,7" fill="#dfe3ee"/></svg>`],
  ['F06', 'Forked Prong Rail', 'LOW RANK',
    `height:1px;background:#3a4052`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 7H10L15 2.5H23M10 7L15 11.5H23M15 7H21" stroke="#6f7891" stroke-width="1.1"/><polygon points="20,5 24,7 20,9" fill="#e2e6f0"/></svg>`],
  ['F07', 'Notched I-Beam', 'ADMIN',
    `height:7px;background:rgba(255,255,255,0.03);border-top:1px solid #40485c;border-bottom:1px solid #40485c`,
    `<svg class="cap" width="22" height="14" viewBox="0 0 22 14" fill="none"><rect x="0" y="3" width="4" height="8" fill="#394052"/><path d="M6 3H16L21 7L16 11H6V8.5H13.5L16 7L13.5 5.5H6Z" fill="#7c869f"/></svg>`],
  ['F08', 'Twin-Needle Lance', 'WELCOME',
    `height:5px;display:flex;flex-direction:column;justify-content:space-between;border-top:1px solid #485066;border-bottom:1px solid #485066`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><polygon points="0,3.5 25,4.8 0,6" fill="#6b748c"/><polygon points="0,8 25,9.2 0,10.5" fill="#9ea7bd"/><rect x="19" y="5.5" width="4" height="3" fill="#edf0f7"/></svg>`],
  ['F09', 'Folded Ribbon Steel', 'LOBBIES',
    `height:5px;border-top:1px solid #2e3342;border-bottom:1px solid #2e3342`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><polygon points="0,4 14,4 18,7 4,7" fill="#3e4558"/><polygon points="4,7 18,7 22,10 8,10" fill="#8b94ad"/><polygon points="18,4.5 23,7 18,9.5" fill="#e6e9f2"/></svg>`],
  ['F10', 'Winged Dagger Flange', 'EVENTS',
    `height:1px;background:linear-gradient(90deg,transparent,#5a637a)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 7H24M10 1.5L16 7L10 12.5M4 3.5L9 7L4 10.5" stroke="#646e87" stroke-width="1.1"/><polygon points="15,4.5 25,7 15,9.5 18,7" fill="#eef0f6"/></svg>`],
  ['F11', 'Monolith Taper Bar', 'OWNER',
    `height:3px;background:linear-gradient(90deg,transparent,#858fa8)`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><polygon points="0,5.5 20,2 24,7 20,12 0,8.5" fill="rgba(182,190,210,0.16)" stroke="#9aa3b8" stroke-width="1"/><polygon points="15,4.5 22,7 15,9.5" fill="#f3f4f6"/></svg>`],
  ['F12', 'Stepped Conduit Lock', 'SUPPORT',
    `height:7px;border-top:1px solid #2b303d;border-bottom:1px solid #2b303d`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><path d="M0 3H8V6H14V8H22M0 11H10V8H14" stroke="#68728c" stroke-width="1.2"/><rect x="18" y="4" width="5" height="6" fill="#cdd3e2"/></svg>`],
  ['F13', 'Razor Slant Array', 'OTHER',
    `height:1px;background:#303647`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><polygon points="0,9 5,9 9,5 4,5" fill="#3a4154"/><polygon points="8,9 13,9 17,5 12,5" fill="#636c85"/><polygon points="16,9 21,9 25,5 20,5" fill="#dce0ec"/></svg>`],
  ['F14', 'Double-Diamond Steel', 'COMMUNITY',
    `height:5px;border-top:1px solid #2d3240;border-bottom:1px solid #2d3240`,
    `<svg class="cap" width="24" height="14" viewBox="0 0 24 14" fill="none"><polygon points="6,3 11,7 6,11 1,7" fill="#3e4559"/><polygon points="15,2 22,7 15,12 8,7" stroke="#9aa3b8" stroke-width="1.2"/><polygon points="15,4.8 18.5,7 15,9.2 11.5,7" fill="#eef0f6"/></svg>`],
  ['F15', 'Parallel Rail Clamp', 'VOICE',
    `height:8px;border-top:1px solid #3c4355;border-bottom:1px solid #3c4355`,
    `<svg class="cap" width="20" height="14" viewBox="0 0 20 14" fill="none"><path d="M0 3H12L17 7L12 11H0M10 1V13M14 3.5L19 7L14 10.5" stroke="#858fa8" stroke-width="1.1"/></svg>`],
  ['F16', 'Feathered Steel Wing', 'RANKED',
    `height:1px;background:linear-gradient(90deg,transparent,#4c5469)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 2L14 2L18 5H6M4 7H22M0 12H14L18 9H6" stroke="#6c758f" stroke-width="1.1"/><polygon points="20,4.5 26,7 20,9.5" fill="#e6eaf4"/></svg>`],
  ['F17', 'Truss Bridge Beam', 'STANDARD',
    `height:7px;border-top:1px solid #3b4254;border-bottom:1px solid #3b4254;background:repeating-linear-gradient(135deg,#2a2f3e 0 1px,transparent 1px 7px)`,
    `<svg class="cap" width="18" height="14" viewBox="0 0 18 14" fill="none"><path d="M0 2L8 7L0 12M6 2L14 7L6 12" stroke="#8b94ab" stroke-width="1.2"/><polygon points="12,4 18,7 12,10" fill="#e4e8f2"/></svg>`],
  ['F18', 'Vanguard Spearhead', 'INFO',
    `height:4px;border-top:1px solid #4a5268;border-bottom:1px solid #262b38`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><polygon points="0,7 12,2.5 15,5 22,5 27,7 22,9 15,9 12,11.5" fill="rgba(220,224,236,0.12)" stroke="#9da6bc" stroke-width="1"/><polygon points="19,5 26,7 19,9 21,7" fill="#f5f6f8"/></svg>`],
  ['F19', 'Broadhead Lance', 'STANDARD',
    `height:5px;border-top:1px solid #313747;border-bottom:1px solid #313747`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><polygon points="0,4.5 14,4.5 22,1.5 27,7 22,12.5 14,9.5 0,9.5" fill="rgba(182,190,210,0.12)" stroke="#8b94ab" stroke-width="1"/><path d="M4 7H25" stroke="#eef0f6" stroke-width="1.1"/></svg>`],
  ['F20', 'Split-Tip Sabre', 'RANKED',
    `height:7px;border-top:1px solid #353b4e;border-bottom:1px solid #202430`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><path d="M0 2H18L27 6H12L10 8H27L18 12H0" fill="rgba(255,255,255,0.06)" stroke="#7c859e" stroke-width="1"/><polygon points="20,5 27,7 20,9" fill="#f0f2f7"/></svg>`],
  ['F21', 'Stepped Armor Plate', 'ADMIN',
    `height:8px;border-top:1px solid #3a4052;border-bottom:1px solid #3a4052;background:rgba(255,255,255,0.025)`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><polygon points="0,2 10,2 14,5 20,5 25,7 20,9 14,9 10,12 0,12 4,7" fill="#3a4154" stroke="#858fa8" stroke-width="0.9"/><rect x="15" y="6" width="5" height="2" fill="#f0f2f7"/></svg>`],
  ['F22', 'Twin-Shear Blade', 'TRY HARD',
    `height:1px;background:linear-gradient(90deg,transparent,#788199)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><polygon points="0,3 22,3 27,6.2 8,6.2" fill="#5e677e"/><polygon points="0,11 22,11 27,7.8 8,7.8" fill="#a2abc0"/><polygon points="22,5.5 28,7 22,8.5" fill="#f5f6f8"/></svg>`],
  ['F23', 'Chevron Rail Lock', 'HIGH RANK',
    `height:5px;border-top:1px solid #303646;border-bottom:1px solid #303646`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 3L5 7L0 11M6 3L11 7L6 11" stroke="#535c73" stroke-width="1.4"/><rect x="13" y="3" width="2" height="8" fill="#7c859e"/><polygon points="17,3.5 25,7 17,10.5 19.5,7" fill="#e6e9f2"/></svg>`],
  ['F24', 'Origami Dart Wing', 'MID RANK',
    `height:1px;background:linear-gradient(90deg,transparent,#5a637a)`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><polygon points="0,7 26,7 10,1.5 14,7" fill="#a5aec4"/><polygon points="0,7 26,7 10,12.5 14,7" fill="#4f586e"/></svg>`],
  ['F25', 'Cantilever Steel Arm', 'LOW RANK',
    `height:6px;border-top:1px solid #3d4457`,
    `<svg class="cap" width="26" height="14" viewBox="0 0 26 14" fill="none"><path d="M0 3H16L25 11H16L11 6H0Z" fill="rgba(182,190,210,0.18)" stroke="#8b94ab" stroke-width="1"/><rect x="18" y="2.5" width="4" height="2.5" fill="#e8ebf3"/></svg>`],
  ['F26', 'Nested Spear Spine', 'WELCOME',
    `height:3px;border-top:1px solid #485066;border-bottom:1px solid #242936`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><path d="M0 7H27" stroke="#5a637a" stroke-width="1"/><polygon points="2,4.5 9,7 2,9.5" fill="#495268"/><polygon points="10,3 19,7 10,11 13,7" fill="#828ba3"/><polygon points="19,4 27,7 19,10 21,7" fill="#f0f2f7"/></svg>`],
  ['F27', 'Milled Girder Slot', 'LOBBIES',
    `height:7px;background:repeating-linear-gradient(90deg,rgba(255,255,255,0.06) 0 8px,transparent 8px 11px);border-top:1px solid #3b4254;border-bottom:1px solid #3b4254`,
    `<svg class="cap" width="20" height="14" viewBox="0 0 20 14" fill="none"><path d="M0 2H10L16 7L10 12H0" stroke="#7d86a0" stroke-width="1.2"/><polygon points="12,4 19,7 12,10" fill="#e5e8f0"/></svg>`],
  ['F28', 'Tri-Fin Stabilizer', 'EVENTS',
    `height:1px;background:#3a4154`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><polygon points="0,1 8,1 14,5 6,5" fill="#474f64"/><polygon points="0,13 8,13 14,9 6,9" fill="#474f64"/><rect x="0" y="6" width="22" height="2" fill="#9ea7bd"/><polygon points="20,4.5 27,7 20,9.5" fill="#f3f4f6"/></svg>`],
  ['F29', 'Tactical Rail Bayonet', 'OTHER',
    `height:5px;border-top:1px solid #2c3140;border-bottom:1px solid #4e566d`,
    `<svg class="cap" width="28" height="14" viewBox="0 0 28 14" fill="none"><rect x="0" y="2" width="3" height="10" fill="#525a70"/><path d="M5 4H17L26 10H5Z" fill="rgba(182,190,210,0.16)" stroke="#9da6bc" stroke-width="1"/><path d="M9 6.5H18" stroke="#f0f2f7" stroke-width="1"/></svg>`],
  ['F30', 'Imperial Steel Halberd', 'INFO',
    `height:9px;border-top:1px solid #303647;border-bottom:1px solid #303647`,
    `<svg class="cap" width="30" height="14" viewBox="0 0 30 14" fill="none"><path d="M0 7H29M6 2L12 7L6 12" stroke="#68728c" stroke-width="1"/><polygon points="12,1.5 22,4.5 29,7 22,9.5 12,12.5 16,7" fill="rgba(210,216,230,0.16)" stroke="#aeb6ca" stroke-width="1"/><polygon points="20,5 28,7 20,9 22,7" fill="#f5f6f8"/></svg>`],
  ];

  const T_LIST = [
    ['T01', 'Hairline Dash', '───', 'dim'],
    ['T02', 'Dash & Dot', '── ·', ''],
    ['T03', 'Brass Diamond', '── ◇', 'brass'],
    ['T04', 'Brass Target', '── ◈', 'brass'],
    ['T05', 'Twin Slashes', '─ ╱╱', ''],
    ['T06', 'Arrowhead', '── ▸', ''],
    ['T07', 'Quiet Ellipsis', '· · ·', 'dim'],
    ['T08', 'Stop Tick', '── ╵', ''],
    ['T09', 'Double Dash', '── ──', 'dim'],
    ['T10', 'Dot Dash Dot', '· ─ ·', 'dim'],
    ['T11', 'Hollow Dot', '── ○', 'dim'],
    ['T12', 'Solid Dot', '── •', ''],
    ['T13', 'Brass Dot', '── ●', 'brass'],
    ['T14', 'Twin Ticks', '── ║', ''],
    ['T15', 'Upper Corner', '── ┐', ''],
    ['T16', 'Lower Corner', '── ┘', ''],
    ['T17', 'Chevron Pair', '── »', ''],
    ['T18', 'Brass Spark', '── ✦', 'brass'],
    ['T19', 'Star Dot', '· ✦', 'brass'],
    ['T20', 'Vertical Bar', '── │', 'dim'],
    ['T21', 'Equal Rail', '═ ═', ''],
    ['T22', 'Brass Equal', '═ ◈', 'brass'],
    ['T23', 'Crosshair', '─ + ─', 'dim'],
    ['T24', 'Triple Slash', '///', 'dim'],
    ['T25', 'Double Diamond', '◇ ◇', 'brass'],
    ['T26', 'Split Arrow', '─ ››', ''],
    ['T27', 'Dotted Rail', '╌╌ ·', 'dim'],
    ['T28', 'Bracket Cap', '── ]', 'dim'],
  ];
  const K_LIST = [
    ['K01', 'Brass Edge Plate', 'bk-1'],
    ['K02', 'Brass Fade Rule', 'bk-2'],
    ['K03', 'Hatch Tag', 'bk-3'],
    ['K04', 'Studio Bevel', 'bk-4'],
    ['K05', 'Slate Fade Bar', 'bk-5'],
    ['K06', 'Dashed Brass Line', 'bk-6'],
    ['K07', 'Double Hairline', 'bk-7'],
    ['K08', 'Brass Glow Edge', 'bk-8'],
    ['K09', 'Brass Top Bar', 'bk-9'],
    ['K10', 'Double Brass Edge', 'bk-10'],
    ['K11', 'Steel Top & Bottom', 'bk-11'],
    ['K12', 'Minimal Pill', 'bk-12'],
    ['K13', 'Soft Solid Plate', 'bk-13'],
    ['K14', 'Right Accent Edge', 'bk-14'],
    ['K15', 'Twin Side Bars', 'bk-15'],
    ['K16', 'Diagonal Fade', 'bk-16'],
    ['K17', 'Dotted Bottom Rule', 'bk-17'],
    ['K18', 'Fine Grid Texture', 'bk-18'],
    ['K19', 'Pinstripe Back', 'bk-19'],
    ['K20', 'Corner Bracket', 'bk-20'],
    ['K21', 'Brass Underline', 'bk-21'],
    ['K22', 'Steel Underline', 'bk-22'],
    ['K23', 'Tapered Shadow Bar', 'bk-23'],
    ['K24', 'Center Fade Plate', 'bk-24'],
    ['K25', 'Brass Left Notch', 'bk-25'],
    ['K26', 'Slate Chamfer', 'bk-26'],
    ['K27', 'Subtle Raised Key', 'bk-27'],
    ['K28', 'Double Underline', 'bk-28'],
  ];

  const ALL = [
    ...B_LIST.map(([id, name, _lbl, trackCss, cap]) => ({ id, family: 'B', mode: 'wings', labelClass: 'gold', name, trackCss, cap })),
    ...C_IDX_LIST.map(([id, name, _lbl, num, bg, fg, trackCss, cap, extra]) => ({ id, family: 'C', mode: 'index', labelClass: 'hud', name, num, bg, fg, trackCss, cap, extra: extra || '' })),
    ...C_CLEAN_LIST.map(([id, name, _lbl, trackCss, cap]) => ({ id, family: 'C', mode: 'index', labelClass: 'hud', name, num: '01', bg: '#d6dae4', fg: '#0c0d10', trackCss, cap, extra: '' })),
    ...F_LIST.map(([id, name, _lbl, trackCss, cap]) => ({ id, family: 'F', mode: 'wings', labelClass: 'stl', name, trackCss, cap })),
    ...T_LIST.map(([id, name, mark, tone]) => ({ id, family: 'T', mode: 'trail', labelClass: 'hud', name, mark, tone })),
    ...K_LIST.map(([id, name, cls]) => ({ id, family: 'K', mode: 'back', labelClass: 'hud', name, cls })),
  ];
  const BY_ID = new Map(ALL.map((d) => [d.id, d]));

  function normalizeColor(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(s)) return s;
    if (/^[0-9a-f]{6}$/.test(s)) return `#${s}`;
    return '';
  }

  function hexToRgb(hex) {
    const c = normalizeColor(hex);
    if (!c) return null;
    return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  }

  function contrastFg(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return '#0c0d10';
    const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return lum > 0.58 ? '#0c0d10' : '#f3f4f6';
  }

  function parseStyle(raw) {
    const s = String(raw || '').trim();
    if (!s) return { id: '', showNum: true, customNum: '', color: '', trailPos: 'after' };
    const [base, colRaw] = s.split('@');
    const color = normalizeColor(colRaw);
    const [id, mod] = String(base || '').split('#');
    if (mod === 'none') return { id, showNum: false, customNum: '', color, trailPos: 'after' };
    if (mod === 'pre') return { id, showNum: true, customNum: '', color, trailPos: 'before' };
    const customNum = mod ? String(mod).trim().slice(0, 4) : '';
    return { id, showNum: true, customNum, color, trailPos: 'after' };
  }

  function formatStyle(rawId, opts = {}) {
    const { id } = parseStyle(rawId);
    const color = normalizeColor(opts.color);
    const colSuffix = color ? `@${color.slice(1)}` : '';
    const d = BY_ID.get(id);
    if (!d) return colSuffix;
    if (d.family === 'T') return `${d.id}${opts.trailPos === 'before' ? '#pre' : ''}${colSuffix}`;
    if (d.family !== 'C') return `${d.id}${colSuffix}`;
    if (opts.showNum === false) return `${d.id}#none${colSuffix}`;
    const num = String(opts.customNum || '').trim().slice(0, 4);
    return `${d.id}${num ? `#${num}` : ''}${colSuffix}`;
  }

  // Recolors SVG strokes/fills, tracks, rails, backing plates, and labels while preserving dark cutout fills.
  const KEEP_DARK = new Set(['#121318', '#0c0d10', '#052e16', '#1c202a', '#20242e', '#202430', '#16181f', '#12131a']);
  function tintArt(str, hex) {
    const rgb = hexToRgb(hex);
    if (!rgb || !str) return str;
    const [r, g, b] = rgb;
    return String(str)
      .replace(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)/gi, (_, a) => `rgba(${r},${g},${b},${a})`)
      .replace(/#[0-9a-f]{6}\b/gi, (m) => (KEEP_DARK.has(m.toLowerCase()) ? m : hex))
      .replace(/#(?:fff|ffffff)\b/gi, hex);
  }

  function tintStyleBlock(d, hex, trackCss, capHtml, showNum, idxTxt, trailPos) {
    const tintedTrack = tintArt(trackCss, hex);
    const tintedCap = tintArt(capHtml, hex);
    const fg = contrastFg(hex);
    const rgb = hexToRgb(hex);
    const rgba = (a) => (rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})` : hex);
    if (d.family === 'T') {
      const lbl = `<span class="vd-lbl ${d.labelClass}" style="color:${hex};">${escHtml(idxTxt)}</span>`;
      const mark = `<span class="vd-trail" style="color:${rgba(0.78)};">${escHtml(d.mark)}</span>`;
      return trailPos === 'before' ? mark + lbl : lbl + mark;
    }
    if (d.family === 'K') {
      let bkStyle = '';
      if (d.cls === 'bk-1') bkStyle = `background:${rgba(0.11)};border-left-color:${hex};`;
      else if (d.cls === 'bk-2') bkStyle = `background:linear-gradient(90deg,${rgba(0.2)},${rgba(0.03)});border-bottom-color:${rgba(0.68)};`;
      else if (d.cls === 'bk-3') bkStyle = `background:repeating-linear-gradient(-45deg,${rgba(0.1)} 0 2px,transparent 2px 6px);border-color:${rgba(0.45)};`;
      else if (d.cls === 'bk-4') bkStyle = `background:${rgba(0.12)};box-shadow:inset 0 -1px 0 ${rgba(0.65)},inset 0 1px 0 ${rgba(0.32)};`;
      else if (d.cls === 'bk-5') bkStyle = `background:linear-gradient(90deg,${rgba(0.22)},transparent 85%);border-left-color:${hex};`;
      else if (d.cls === 'bk-6') bkStyle = `border-bottom-color:${rgba(0.78)};`;
      else if (d.cls === 'bk-7') bkStyle = `background:${rgba(0.09)};border-top-color:${rgba(0.55)};border-bottom-color:${rgba(0.55)};`;
      else if (d.cls === 'bk-8') bkStyle = `background:radial-gradient(circle at 0% 50%,${rgba(0.26)},transparent 72%);border-left-color:${rgba(0.85)};`;
      else if (d.cls === 'bk-9') bkStyle = `background:${rgba(0.09)};border-top-color:${hex};`;
      else if (d.cls === 'bk-10') bkStyle = `background:${rgba(0.08)};border-top-color:${rgba(0.68)};border-bottom-color:${rgba(0.68)};`;
      else if (d.cls === 'bk-11') bkStyle = `background:${rgba(0.06)};border-top-color:${rgba(0.5)};border-bottom-color:${rgba(0.5)};`;
      else if (d.cls === 'bk-12') bkStyle = `background:${rgba(0.14)};border-color:${rgba(0.4)};`;
      else if (d.cls === 'bk-13') bkStyle = `background:${rgba(0.18)};`;
      else if (d.cls === 'bk-14') bkStyle = `background:${rgba(0.09)};border-right-color:${hex};`;
      else if (d.cls === 'bk-15') bkStyle = `background:${rgba(0.08)};border-left-color:${hex};border-right-color:${hex};`;
      else if (d.cls === 'bk-16') bkStyle = `background:linear-gradient(135deg,${rgba(0.2)},transparent 78%);border-color:${rgba(0.32)};`;
      else if (d.cls === 'bk-17') bkStyle = `border-bottom-color:${rgba(0.78)};`;
      else if (d.cls === 'bk-18') bkStyle = `background-image:linear-gradient(${rgba(0.12)} 1px,transparent 1px),linear-gradient(90deg,${rgba(0.12)} 1px,transparent 1px);border-color:${rgba(0.34)};`;
      else if (d.cls === 'bk-19') bkStyle = `background:repeating-linear-gradient(90deg,${rgba(0.1)} 0 1px,transparent 1px 5px);border-color:${rgba(0.35)};`;
      else if (d.cls === 'bk-20') bkStyle = `background:${rgba(0.07)};box-shadow:inset 2px 2px 0 ${hex},inset -2px -2px 0 ${rgba(0.45)};`;
      else if (d.cls === 'bk-21') bkStyle = `border-bottom-color:${hex};`;
      else if (d.cls === 'bk-22') bkStyle = `border-bottom-color:${rgba(0.75)};`;
      else if (d.cls === 'bk-23') bkStyle = `background:linear-gradient(90deg,${rgba(0.22)},${rgba(0.02)});`;
      else if (d.cls === 'bk-24') bkStyle = `background:linear-gradient(90deg,transparent,${rgba(0.2)},transparent);`;
      else if (d.cls === 'bk-25') bkStyle = `background:${rgba(0.08)};border-left-color:${hex};border-bottom-color:${rgba(0.35)};`;
      else if (d.cls === 'bk-26') bkStyle = `background:${rgba(0.1)};border-color:${rgba(0.46)};`;
      else if (d.cls === 'bk-27') bkStyle = `background:${rgba(0.11)};border-color:${rgba(0.32)};box-shadow:inset 0 1px 0 ${rgba(0.36)},inset 0 -1px 0 rgba(0,0,0,0.45);`;
      else if (d.cls === 'bk-28') bkStyle = `border-bottom-color:${hex};`;
      return `<span class="vd-back ${d.cls}" style="${bkStyle}"><span class="vd-lbl ${d.labelClass}" style="color:${hex};">${escHtml(idxTxt)}</span></span>`;
    }
    return { tintedTrack, tintedCap, fg };
  }

  function escHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, (ch) => (
      ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;'
    ));
  }

  // Preserves exact user-entered channel text (no glyph stripping or casing changes)
  function stripLegacy(raw) {
    return String(raw || '').trim() || 'Category';
  }

  // Right-to-left native pattern extension for all 30 Broadcast (C01-C30) styles on voice channels
  function renderBroadcastLive(d, count, max) {
    const n = Math.max(0, Number(count) || 0);
    // Empty rooms render the exact untouched default design
    if (n === 0) return { fillHtml: '', cap: d.cap };

    const capMax = Number(max) > 0 ? Number(max) : 6;
    const pct = Math.min(1, Math.max(0.08, n / capMax));
    const p = Math.round(pct * 100);
    const id = d.id;
    const ramp = (i, total, pal) => pal[Math.min(pal.length - 1, Math.floor((i / Math.max(1, total - 1)) * (pal.length - 1)))];
    const svg = (w, h, body) => `<svg class="cap" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">${body}</svg>`;

    // C01 / C19: more diagonal slashes growing right -> left
    if (id === 'C01' || id === 'C19') {
      const total = 4 + Math.max(1, Math.round(pct * 8));
      const w = total * 5 + 2;
      const pal = ['#474f64', '#5a6278', '#7d86a0', '#b4bacb', '#e2e5ed'];
      let b = '';
      for (let i = 0; i < total; i++) {
        const x = i * 5;
        b += `<path d="M${x + 4} 1L${x + 1} 9" stroke="${ramp(i, total, pal)}" stroke-width="1.3"/>`;
      }
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C02: more small horizontal boxes growing right -> left
    if (id === 'C02') {
      const total = 3 + Math.max(1, Math.round(pct * 7));
      const pal = ['#3d4457', '#464d61', '#68718a', '#959eb5', '#d6dae4'];
      let x = 1, b = '';
      for (let i = 0; i < total; i++) {
        const bw = i === 0 ? 6 : 4;
        b += `<rect x="${x}" y="4" width="${bw}" height="4" fill="${ramp(i, total, pal)}"/>`;
        x += bw + 3;
      }
      return { fillHtml: '', cap: svg(x, 12, b) };
    }

    // C03: more ascending signal ramp bars growing right -> left
    if (id === 'C03') {
      const total = 5 + Math.max(1, Math.round(pct * 7));
      const w = total * 5 + 1;
      const pal = ['#3f4659', '#58617a', '#7c86a3', '#b0b8cc', '#eef0f5'];
      let b = '';
      for (let i = 0; i < total; i++) {
        const h = Math.round((2.5 + (i / Math.max(1, total - 1)) * 7.5) * 10) / 10;
        b += `<rect x="${i * 5 + 1}" y="${(11 - h).toFixed(1)}" width="3" height="${h.toFixed(1)}" fill="${ramp(i, total, pal)}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C04: more caliper ticks along spine growing right -> left
    if (id === 'C04') {
      const total = 3 + Math.max(1, Math.round(pct * 8));
      const w = total * 6 + 2;
      const pal = ['#525a70', '#6c758f', '#9ba4bc', '#d4d9e5'];
      let b = `<path d="M0 6H${w - 2}" stroke="#6c758f" stroke-width="1.2"/>`;
      for (let i = 0; i < total; i++) {
        const x = (i + 1) * 6;
        const tall = i % 2 === 0 || i === total - 1;
        b += `<path d="M${x} ${tall ? 1.5 : 3.5}V${tall ? 10.5 : 8.5}" stroke="${ramp(i, total, pal)}" stroke-width="1.2"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C05 / C23: more slanted accent/brass parallelograms growing right -> left
    if (id === 'C05' || id === 'C23') {
      const gold = id === 'C05' ? '#e5c07b' : `${G}0.92)`;
      const total = 3 + Math.max(1, Math.round(pct * 6));
      const step = 8;
      const w = total * step + 2;
      const litGold = Math.max(1, Math.round(pct * total));
      let b = '';
      for (let i = 0; i < total; i++) {
        const x = i * step;
        const fill = i >= total - litGold ? gold : (i >= total - litGold - 2 ? '#8b94ab' : '#4a5268');
        b += `<polygon points="${x + 2},2 ${x + 8},2 ${x + 5},8 ${x - 1 < 0 ? 0 : x - 1},8" fill="${fill}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C06: Vernier Tick Ruler fills right -> left along track
    if (id === 'C06') {
      const fillHtml = `<span class="vd-track-fill" style="width:${p}%;height:6px;background:repeating-linear-gradient(90deg,#cfd4e0 0 1px,transparent 1px 5px);border-bottom:1px solid #9aa3b8;"></span>`;
      return { fillHtml, cap: d.cap };
    }

    // C07: more varied-width barcode bars growing right -> left
    if (id === 'C07') {
      const widths = [1.5, 3, 1, 2, 4, 1.5, 3.5];
      const pal = ['#444b5e', '#59627a', '#77819c', '#9ea7bd', '#dfe3ec'];
      const total = 7 + Math.max(2, Math.round(pct * 10));
      let x = 0, b = '';
      for (let i = 0; i < total; i++) {
        const bw = widths[i % widths.length];
        b += `<rect x="${x.toFixed(1)}" y="2" width="${bw}" height="8" fill="${ramp(i, total, pal)}"/>`;
        x += bw + 1.8;
      }
      return { fillHtml: '', cap: svg(Math.ceil(x), 12, b) };
    }

    // C08: more > chevrons growing right -> left before end block
    if (id === 'C08') {
      const total = 3 + Math.max(1, Math.round(pct * 7));
      const w = total * 6 + 6;
      const pal = ['#525a70', '#7c859e', '#aeb6ca', '#e4e7ef'];
      let b = '';
      for (let i = 0; i < total; i++) {
        const x = i * 6 + 1;
        b += `<path d="M${x} 1L${x + 5} 5L${x} 9" stroke="${ramp(i, total, pal)}" stroke-width="1.4"/>`;
      }
      b += `<rect x="${total * 6 + 2}" y="3" width="3" height="4" fill="#cfd5e4"/>`;
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C09: more live green 4x4 boxes growing right -> left before the arrow
    if (id === 'C09') {
      const boxes = 1 + Math.max(1, Math.round(pct * 7));
      const bxW = boxes * 6;
      const w = bxW + 15;
      let b = '';
      for (let i = 0; i < boxes; i++) {
        const op = (0.45 + (i / Math.max(1, boxes - 1)) * 0.55).toFixed(2);
        b += `<rect x="${i * 6}" y="3" width="4" height="4" fill="#23a55a" opacity="${op}"/>`;
      }
      b += `<path d="M${bxW + 1} 5H${w - 1}M${w - 5} 2L${w - 1} 5L${w - 5} 8" stroke="#858fa8" stroke-width="1.2"/>`;
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C10: more small 3x3 boxes inside widening [ ... ] timecode brackets
    if (id === 'C10') {
      const boxes = 2 + Math.max(1, Math.round(pct * 7));
      const w = boxes * 7 + 10;
      const pal = ['#727b94', '#9aa3b8', '#c8cedd', '#eef0f5'];
      let b = `<path d="M4 2H1V10H4M${w - 4} 2H${w - 1}V10H${w - 4}" stroke="#858fa8" stroke-width="1.3"/>`;
      for (let i = 0; i < boxes; i++) {
        b += `<rect x="${7 + i * 7}" y="4.5" width="3" height="3" fill="${ramp(i, boxes, pal)}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C11: more alternating up/down offset slanted boxes growing right -> left
    if (id === 'C11') {
      const total = 3 + Math.max(1, Math.round(pct * 7));
      const step = 7;
      const w = total * step + 3;
      const pal = ['#4f576d', '#6f7994', '#9aa3b8', '#d8dce8', '#f3f4f6'];
      let b = '';
      for (let i = 0; i < total; i++) {
        const x = i * step;
        const top = i % 2 === 0;
        const y1 = top ? 1 : 7, y2 = top ? 5 : 11;
        b += `<polygon points="${x + 2},${y1} ${x + 9},${y1} ${x + 6},${y2} ${x},${y2}" fill="${ramp(i, total, pal)}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C12: lengthened stepped plate with more under-notches growing right -> left
    if (id === 'C12') {
      const notches = 1 + Math.max(1, Math.round(pct * 6));
      const w = 16 + notches * 8;
      let b = `<path d="M0 6H8L11 2H${w}" stroke="#858fa8" stroke-width="1.2"/>`;
      for (let i = 0; i < notches; i++) {
        const x = 14 + i * 8;
        b += `<rect x="${x}" y="6" width="5" height="3" fill="${i === notches - 1 ? '#e8ecf5' : '#858fa8'}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C13: more crosshair reticles growing right -> left along spine
    if (id === 'C13') {
      const nodes = 1 + Math.max(1, Math.round(pct * 4));
      const w = nodes * 14 + 6;
      let b = `<path d="M0 6H${w - 2}" stroke="#7d869e" stroke-width="1"/>`;
      for (let i = 0; i < nodes; i++) {
        const cx = 12 + i * 14;
        const hi = i === nodes - 1;
        b += `<path d="M${cx} 1V11M${cx - 4} 4H${cx + 4}M${cx - 4} 8H${cx + 4}" stroke="${hi ? '#b4bccf' : '#656e85'}" stroke-width="1"/>`
          + `<rect x="${cx - 1.5}" y="4.5" width="3" height="3" fill="${hi ? '#eceff5' : '#8a93ab'}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C14: more segmented 6x4 progress blocks growing right -> left
    if (id === 'C14') {
      const total = 4 + Math.max(1, Math.round(pct * 6));
      const w = total * 8;
      const pal = ['#323848', '#5e677e', '#8d96ad', '#c5cbd9', '#eef0f5'];
      let b = '';
      for (let i = 0; i < total; i++) {
        b += `<rect x="${i * 8}" y="3" width="6" height="4" fill="${ramp(i, total, pal)}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C15: more red < arrows growing right -> left before red square
    if (id === 'C15') {
      const arrows = 3 + Math.max(1, Math.round(pct * 7));
      const w = arrows * 5 + 7;
      let b = '';
      for (let i = 0; i < arrows; i++) {
        const x = i * 5;
        const op = (0.45 + (i / Math.max(1, arrows - 1)) * 0.55).toFixed(2);
        b += `<path d="M${x + 2} 1L${x} 5L${x + 2} 9" stroke="#e0484a" stroke-width="1.3" opacity="${op}"/>`;
      }
      b += `<rect x="${arrows * 5 + 2}" y="3" width="4" height="4" fill="#e0484a"/>`;
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C16: longer forked dual-prong telemetry tail extending right -> left
    if (id === 'C16') {
      const ext = Math.round(pct * 48);
      const w = 18 + ext;
      const b = `<path d="M0 5H6L9 2H${w}M9 8H${w}" stroke="#9da6bc" stroke-width="1.15"/>`;
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C17: longer 3-bar stacked micro-meter extending right -> left
    if (id === 'C17') {
      const ext = Math.round(pct * 52);
      const w = 26 + ext;
      const m2 = Math.round(w * 0.72);
      const m3 = Math.round(w * 0.44);
      const b = `<path d="M0 2H${w}M${w - m2} 6H${w - 7}M${w - m3} 10H${w}" stroke="#7d86a0" stroke-width="1.4"/>`
        + `<rect x="${w - 5}" y="5" width="5" height="2" fill="#e6e9f2"/>`;
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C18: Twin-Cut Index Rail fills right -> left with diagonal hatch + more > chevrons
    if (id === 'C18') {
      const chev = 3 + Math.max(1, Math.round(pct * 4));
      const w = chev * 6 - 2;
      let b = '';
      for (let i = 0; i < chev; i++) {
        const x = i * 6;
        b += `<path d="M${x} 2L${x + 4} 6L${x} 10" stroke="${i === chev - 1 ? '#e8ecf4' : '#8a93ab'}" stroke-width="1.3"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C20: more alternating tall/short double tick tails growing right -> left
    if (id === 'C20') {
      const pairs = 3 + Math.max(1, Math.round(pct * 6));
      const total = pairs * 2;
      const w = total * 4 + 2;
      const pal = ['#525a70', '#7d86a0', '#b4bccf', '#eef0f5'];
      let b = '';
      for (let i = 0; i < total; i++) {
        const x = 2 + i * 4;
        const tall = i % 2 === 0;
        const y1 = tall ? (i >= total - 2 ? 1.5 : 2) : 4;
        const y2 = tall ? (i >= total - 2 ? 10.5 : 10) : 8;
        b += `<path d="M${x} ${y1}V${y2}" stroke="${ramp(i, total, pal)}" stroke-width="1.2"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C21: more HUD equalizer bars growing right -> left
    if (id === 'C21') {
      const heights = [3, 5, 8, 6, 9, 7, 4, 8, 5, 9, 6, 10, 7, 9];
      const pal = ['#3a4154', '#4f5870', '#6f7994', '#8b94ad', '#b7bece', '#eef0f5'];
      const total = 6 + Math.max(1, Math.round(pct * 8));
      const w = Math.ceil(total * 4.5) + 1;
      let b = '';
      for (let i = 0; i < total; i++) {
        const h = heights[i % heights.length];
        b += `<rect x="${(i * 4.5).toFixed(1)}" y="${11 - h}" width="2.5" height="${h}" fill="${ramp(i, total, pal)}"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C22: Notched Scope Rail fills dashed track solid right -> left + extra notch marks
    if (id === 'C22') {
      const notches = 1 + Math.max(1, Math.round(pct * 4));
      const w = 16 + notches * 7;
      let b = `<path d="M0 6H${w - 4}M${w - 4} 2V10" stroke="#9099b0" stroke-width="1.2"/>`;
      for (let i = 0; i < notches; i++) {
        const nx = w - 10 - i * 7;
        b += `<path d="M${nx} 2L${nx + 4} 6L${nx} 10" stroke="${i === 0 ? '#e2e5ed' : '#7d86a0'}" stroke-width="1.2"/>`;
      }
      b += `<rect x="${w - 3}" y="4.5" width="2.5" height="3" fill="#e2e5ed"/>`;
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C24: Diagonal Hazard Hatch — discrete slanted red boxes per user (growing right -> left)
    if (id === 'C24') {
      const boxes = Math.min(n, 7);
      const step = 10;
      const w = boxes * step + 8;
      let polys = '';
      for (let i = 0; i < boxes; i++) {
        const x = i * step;
        polys += `<polygon points="${x},2 ${x + 8},2 ${x + 14},10 ${x + 6},10" fill="rgba(224,72,74,0.34)" stroke="#e0484a" stroke-width="1"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, polys) };
    }

    // C25: Dual Tapered Track — the two parallel tapered lines extend longer right -> left
    if (id === 'C25') {
      const ext = Math.round(pct * 56);
      const w = 28 + ext;
      const tip = w - 10;
      const b = `<path d="M0 3H${tip}L${tip + 6} 6L${tip} 9H0" stroke="#9099b0" stroke-width="1.15"/>`
        + `<rect x="${w - 4}" y="4.5" width="3" height="3" fill="#eef0f5"/>`;
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C26: Cadence Block Tail — repeats irregular block rhythm (12, 6, 3, 3) growing right -> left
    if (id === 'C26') {
      const rhythm = [12, 6, 3, 3];
      const pal = ['#32384a', '#5b647c', '#929bb3', '#c8cedd', '#eef0f5'];
      const total = 4 + Math.max(1, Math.round(pct * 6));
      let x = 0, b = '';
      for (let i = 0; i < total; i++) {
        const bw = rhythm[i % rhythm.length];
        b += `<rect x="${x}" y="3" width="${bw}" height="4" fill="${ramp(i, total, pal)}"/>`;
        x += bw + 2;
      }
      return { fillHtml: '', cap: svg(x, 10, b) };
    }

    // C27: Emerald Status Fin — adds more << fins growing right -> left before the single emerald square
    if (id === 'C27') {
      const fins = 2 + Math.max(1, Math.round(pct * 6));
      const w = 14 + fins * 4 + 6;
      const sqX = w - 4;
      let b = `<path d="M0 5H9" stroke="#23a55a" stroke-width="1.2"/>`;
      for (let i = 0; i < fins; i++) {
        const x = 13 + i * 4;
        const col = i >= fins - 2 ? '#23a55a' : '#6c8a7a';
        b += `<path d="M${x} 2L${x - 3} 5L${x} 8" stroke="${col}" stroke-width="1.2"/>`;
      }
      b += `<rect x="${sqX}" y="3" width="4" height="4" rx="1" fill="#23a55a"/>`;
      return { fillHtml: '', cap: svg(w, 10, b) };
    }

    // C28: Frame Corner Rail — the stepped corner frame itself elongates right -> left
    if (id === 'C28') {
      const ext = Math.round(pct * 56);
      const w = 24 + ext;
      const b = `<path d="M0 6H8L11 2H${w - 1}V10H14" stroke="#9aa3b8" stroke-width="1.15"/>`
        + `<rect x="${w - 7}" y="4.5" width="3" height="3" fill="#eef0f5"/>`;
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C29: more double-slash offset pairs growing right -> left
    if (id === 'C29') {
      const pairs = 3 + Math.max(1, Math.round(pct * 5));
      const w = pairs * 10 - 2;
      const pal = ['#474f64', '#68718a', '#929bb3', '#c8cedd', '#eef0f5'];
      let b = '';
      for (let i = 0; i < pairs; i++) {
        const x = i * 10;
        const col = ramp(i, pairs, pal);
        b += `<path d="M${x + 3} 1L${x} 11M${x + 7} 1L${x + 4} 11" stroke="${col}" stroke-width="1.25"/>`;
      }
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    // C30: Telemetry Square Wave — continuous square-wave cycles extending right -> left into end block
    if (id === 'C30') {
      const cycles = 2 + Math.max(1, Math.round(pct * 5));
      const w = cycles * 10 + 10;
      let path = 'M0 6';
      for (let i = 0; i < cycles; i++) {
        const x = i * 10;
        const hi = i % 2 === 0 ? 2 : 3;
        const lo = i % 2 === 0 ? 10 : 9;
        path += `H${x + 2}V${hi}H${x + 6}V${lo}H${x + 10}`;
      }
      path += `V6H${w}`;
      const b = `<path d="${path}" stroke="#b4bccf" stroke-width="1.15"/><rect x="${w - 3}" y="4.5" width="3" height="3" fill="#f3f4f6"/>`;
      return { fillHtml: '', cap: svg(w, 12, b) };
    }

    return { fillHtml: '', cap: d.cap };
  }

  function renderInner(name, styleId, opts = {}) {
    const clean = stripLegacy(name);
    const parsed = parseStyle(styleId);
    const d = BY_ID.get(parsed.id);
    if (!d) return null;
    const color = opts.color !== undefined ? normalizeColor(opts.color) : parsed.color;
    const lblStyle = color ? ` style="color:${color};"` : '';
    if (d.family === 'T') {
      const trailPos = opts.trailPos === 'before' || opts.trailPos === 'after' ? opts.trailPos : parsed.trailPos;
      if (color) return tintStyleBlock(d, color, '', '', false, clean, trailPos);
      const toneCls = d.tone ? ` ${d.tone}` : '';
      const lbl = `<span class="vd-lbl ${d.labelClass}">${escHtml(clean)}</span>`;
      const mark = `<span class="vd-trail${toneCls}">${escHtml(d.mark)}</span>`;
      return trailPos === 'before' ? mark + lbl : lbl + mark;
    }
    if (d.family === 'K') {
      if (color) return tintStyleBlock(d, color, '', '', false, clean);
      return `<span class="vd-back ${d.cls}"><span class="vd-lbl ${d.labelClass}">${escHtml(clean)}</span></span>`;
    }
    if (d.family === 'C') {
      const live = opts.count !== undefined ? renderBroadcastLive(d, opts.count, opts.max) : { fillHtml: '', cap: d.cap };
      const trackCss = color ? tintArt(d.trackCss, color) : d.trackCss;
      const capHtml = color ? tintArt(live.cap, color) : live.cap;
      const showNum = opts.showNum !== undefined ? Boolean(opts.showNum) : parsed.showNum;
      if (!showNum) {
        return `<span class="vd-lbl ${d.labelClass}"${lblStyle}>${escHtml(clean)}</span>`
          + `<span class="vd-wing"><span class="vd-track" style="${trackCss}">${live.fillHtml}</span>${capHtml}</span>`;
      }
      const overrideNum = opts.customNum !== undefined ? String(opts.customNum || '').trim().slice(0, 4) : parsed.customNum;
      const idxTxt = overrideNum || (opts.idx != null ? String(opts.idx).padStart(2, '0') : d.num);
      const idxStyle = color
        ? `background:${color};color:${contrastFg(color)};${tintArt(d.extra, color)}`
        : `background:${d.bg};color:${d.fg};${d.extra}`;
      return `<span class="vd-idx" style="${idxStyle}">${escHtml(idxTxt)}</span>`
        + `<span class="vd-lbl ${d.labelClass}"${lblStyle}>${escHtml(clean)}</span>`
        + `<span class="vd-wing"><span class="vd-track" style="${trackCss}">${live.fillHtml}</span>${capHtml}</span>`;
    }
    const trackCss = color ? tintArt(d.trackCss, color) : d.trackCss;
    const capHtml = color ? tintArt(d.cap, color) : d.cap;
    return `<span class="vd-wing"><span class="vd-track" style="${trackCss}"></span>${capHtml}</span>`
      + `<span class="vd-lbl ${d.labelClass}"${lblStyle}>${escHtml(clean)}</span>`
      + `<span class="vd-wing r"><span class="vd-track" style="${trackCss}"></span>${capHtml}</span>`;
  }

  window.DLP_DIVIDERS = {
    list: ALL,
    get: (id) => BY_ID.get(parseStyle(id).id) || null,
    parseStyle,
    formatStyle,
    normalizeColor,
    stripLegacy,
    renderInner,
  };
})();
