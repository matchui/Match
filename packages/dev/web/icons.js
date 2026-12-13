import { SF_SYMBOLS } from './icons-sf.js'

// Complete inline SVG icon library for all 91 Match UI icons
// (rust/nav-core/src/ui.rs :: ICON_GLYPHS). Every icon uses stroke="currentColor"
// on a crisp 24x24 grid so it inherits tone and adapts to light/dark themes.

const P = {
  'alarm-clock': '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3M6.38 18.7 4 21M17.64 18.67 20 21"/>',
  'arrow-left': '<path d="m12 19-7-7 7-7M19 12H5"/>',
  'arrow-up': '<path d="M12 19V5M5 12l7-7 7 7"/>',
  'arrow-up-down': '<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',
  'battery': '<rect x="2" y="7" width="16" height="10" rx="2"/><path d="M22 11v2M6 11v2M10 11v2M14 11v2"/>',
  'bell': '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  'bolt': '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  'calendar': '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  'camera': '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  'check': '<path d="M20 6 9 17l-5-5"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'circle-check': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  'clock': '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'compass': '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  'copy': '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  'crop': '<path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2"/>',
  'distance-ruler': '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2M11.5 9.5l2-2M8.5 6.5l2-2M17.5 15.5l2-2"/>',
  'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  'droplet': '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  'edit': '<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  'external-link': '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  'eye': '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  'file-text': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M16 13H8M16 17H8M10 9H8"/>',
  'first-aid': '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M12 11v6M9 14h6"/>',
  'flag': '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7"/>',
  'flame': '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  'flashlight': '<path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12zM6 6h12M12 12v2"/>',
  'fork': '<circle cx="12" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><path d="M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9M12 12v3"/>',
  'gesture': '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  'globe': '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  'hard-drive': '<path d="M22 12H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11zM6 16h.01M10 16h.01"/>',
  'headphones': '<path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/>',
  'heart': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  'home': '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  'image': '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  'info': '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  'layers': '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  'link': '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  'live-location': '<circle cx="12" cy="12" r="3"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>',
  'locate': '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7"/>',
  'lock': '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  'loop': '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  'magnet': '<path d="m6 15-4-4 6.75-6.77a7.79 7.79 0 0 1 11 11L13 22l-4-4 6.39-6.36a2.14 2.14 0 0 0-3-3L6 15"/>',
  'mail': '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  'map-pin-off': '<path d="M5.43 5.43A8.06 8.06 0 0 0 4 10c0 6 8 12 8 12a29.94 29.94 0 0 0 5-5M19.18 13.52A8.66 8.66 0 0 0 20 10a8 8 0 0 0-10.72-7.54M2 2l20 20"/>',
  'map-pin-plus': '<path d="M19.914 11.105A7.298 7.298 0 0 0 20 10a8 8 0 0 0-16 0c0 4.993 5.539 10.193 7.399 11.799a1 1 0 0 0 1.202 0 32 32 0 0 0 .824-.738"/><circle cx="12" cy="10" r="3"/><path d="M16 18h6M19 15v6"/>',
  'megaphone': '<path d="m3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  'message': '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  'mic': '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/>',
  'moon': '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  'more': '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  'motion-path': '<circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="6" r="2.5"/><path d="M7.2 16.5C10 13 14 11 16.8 7.5"/>',
  'card-view': '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M3 6v12M21 6v12"/>',
  'ellipsis': '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  'facebook': '<circle cx="12" cy="12" r="9.5"/><path d="M12 21.5V10q0-3 3-3h1M9 12.5h6"/>',
  'grid': '<rect x="4" y="3" width="6.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="6.5" height="7.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="7.5" rx="1.5"/>',
  'instagram': '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17" cy="7" r=".5"/>',
  'messages': '<path d="M12 4c5 0 9 3 9 7s-4 7-9 7q-1.3 0-2.6-.3Q7 20 4 20q1.8-1.6 2-3.5Q3 14.5 3 11c0-4 4-7 9-7z"/>',
  'mountain': '<path d="m8 3 4 8 5-5 5 15H2L8 3z"/>',
  'peak-match': '<path d="M3 8V5q0-2 2-2h3M16 3h3q2 0 2 2v3M21 16v3q0 2-2 2h-3M8 21H5q-2 0-2-2v-3"/><path d="m7 16 3.5-5 2.5 3 1.5-2 2.5 4Z"/>',
  'near-me': '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  'earth': '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  'map': '<path d="M14.1 4.6 9.9 2.5a2 2 0 0 0-1.8 0L3.6 4.8A1 1 0 0 0 3 5.7v14.7a1 1 0 0 0 1.4.9l3.7-1.9a2 2 0 0 1 1.8 0l4.2 2.1a2 2 0 0 0 1.8 0l4.5-2.3a1 1 0 0 0 .6-.9V3.6a1 1 0 0 0-1.4-.9l-3.7 1.9a2 2 0 0 1-1.8 0M15 5.8v15M9 3.2v15"/>',
  'palette': '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  'pause': '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  'person': '<circle cx="12" cy="8" r="4"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  'person-standing': '<circle cx="12" cy="5" r="2"/><path d="m9 20 3-6 3 6M6 8l6 2 6-2M12 10v4"/>',
  'phone': '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  'play': '<polygon points="6 3 20 12 6 21 6 3"/>',
  'repeat': '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  'rotate-cw': '<path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
  'route': '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  'route-search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  'save': '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  'share': '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>',
  'shield': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  'signal-off': '<path d="M2 20h.01M7 20v-4M12 20v-8M17 20V8M2 2l20 20"/>',
  'sliders-horizontal': '<line x1="21" y1="4" x2="14" y2="4"/><line x1="10" y1="4" x2="3" y2="4"/><line x1="21" y1="12" x2="12" y2="12"/><line x1="8" y1="12" x2="3" y2="12"/><line x1="21" y1="20" x2="16" y2="20"/><line x1="12" y1="20" x2="3" y2="20"/><line x1="14" y1="2" x2="14" y2="6"/><line x1="8" y1="10" x2="8" y2="14"/><line x1="16" y1="18" x2="16" y2="22"/>',
  'smartwatch': '<rect x="6" y="6" width="12" height="12" rx="3"/><path d="M9 6V3h6v3M9 18v3h6v-3"/>',
  'snowflake': '<path d="M2 12h20M12 2v20m-7-7 2-3-2-3m14 6-2-3 2-3M9 5l3 2 3-2M9 19l3-2 3 2"/>',
  'sos': '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  'sparkles': '<path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/>',
  'star': '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  'stopwatch': '<circle cx="12" cy="13" r="8"/><path d="M10 2h4M12 9v4l2.5 1.5"/>',
  'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  'swipe': '<path d="M5 12h14M15 8l4 4-4 4M9 8l-4 4 4 4"/>',
  'swipe-vertical': '<path d="M12 5v14M8 9l4-4 4 4M8 15l4 4 4-4"/>',
  'tap': '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/>',
  'trash': '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  'turn-left': '<path d="M9 14 4 9l5-5M20 20v-7a4 4 0 0 0-4-4H4"/>',
  'turn-right': '<path d="m15 14 5-5-5-5M4 20v-7a4 4 0 0 1 4-4h12"/>',
  'turn-sharp-left': '<path d="M10 15 4 9l6-6M4 9h10a4 4 0 0 1 4 4v7"/>',
  'turn-sharp-right': '<path d="m14 15 6-6-6-6M20 9H10a4 4 0 0 0-4 4v7"/>',
  'u-turn-left': '<path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>',
  'volume': '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  'warning-triangle': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/>',
  'wifi': '<path d="M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0M2 8.82a15 15 0 0 1 20 0M12 20h.01"/>',
  'x': '<path d="M18 6 6 18M6 6l12 12"/>',
  'arrow-down': '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  'send': '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z"/>',
  'qr-code': '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h2v2h-2zM19 15h2v2h-2zM15 19h2v2h-2zM19 19h2v2h-2z"/>',
  'credit-card': '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  'wallet': '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  'gift': '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  'help-circle': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  'plus': '<path d="M12 5v14M5 12h14"/>',
  'trending-up': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  'sliders-vertical': '<path d="M6 4v16M12 4v16M18 4v16"/><rect x="4" y="7" width="4" height="5" rx="1"/><rect x="10" y="11" width="4" height="5" rx="1"/><rect x="16" y="6" width="4" height="5" rx="1"/>',
  'star': '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" fill="currentColor"/>',
  'bug': '<path d="M8.5 6.5a3.5 3.5 0 0 1 7 0"/><rect x="7" y="8" width="10" height="13" rx="5"/><path d="M12 9v12M7 12H3M21 12h-4M7 17l-3 2M17 17l3 2M7 9 4 7M17 9l3-2"/>',
  'bug-off': '<path d="M8.5 6.5a3.5 3.5 0 0 1 7 0"/><rect x="7" y="8" width="10" height="13" rx="5"/><path d="M7 12H3M21 12h-4M7 17l-3 2M17 17l3 2M7 9 4 7M17 9l3-2M2 2l20 20"/>',
  'dry-ground': '<circle cx="12" cy="11" r="3.5"/><path d="M12 3v1.5M3.5 11H5M19 11h1.5M6.7 5.7l1 1M17.3 5.7l-1 1M3 18h18M8 18l1 2M15 18l1 2"/>',
  'mud': '<ellipse cx="12" cy="18" rx="9" ry="3"/><path d="M7 11 6 8M12 9V5M17 11l1-3"/>',
  'dust': '<path d="M3 8h11M3 12h15M3 16h9"/><circle cx="18" cy="8" r="1"/><circle cx="16" cy="16" r="1"/>',
  'ice': '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3"/>',
  'snow': '<path d="M17.5 13a4 4 0 0 0-1-7.9 5 5 0 0 0-9.5 1.6A3.2 3.2 0 0 0 7 13z"/><path d="M8 17h.01M12 19h.01M16 17h.01M10 21h.01M14 21h.01"/>',
  'grass': '<path d="M3 21h18M5 21c0-5-1-9-3-12M10 21c0-7 0-12 2-17M14 21c1-6 3-11 6-14M18 21c0-3 1-5 3-7"/>',
  'barrier': '<rect x="2" y="7" width="20" height="6" rx="1"/><path d="M6 13v8M18 13v8M8 7l-3 6M14 7l-3 6M20 7l-3 6M4 21h4M16 21h4"/>',
  'haze': '<path d="M18 12a3.5 3.5 0 0 0-1.5-6.7A5 5 0 0 0 7 7a3 3 0 0 0 0 5z"/><path d="M3 16h18M6 20h12"/>',
  'litter': '<path d="M10 2h4v3h-4zM9 5h6l2 3v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V8z"/><path d="M7 12h10M7 16h10"/>',
  'poison-leaf': '<path d="M4 20C4 9 9 4 20 4c0 11-5 16-16 16z"/><path d="M12 8v4M12 15.5h.01M4 20l-2 2"/>',
  'flower': '<circle cx="12" cy="4.5" r="2"/><circle cx="8.8" cy="7" r="2"/><circle cx="15.2" cy="7" r="2"/><circle cx="10" cy="10.5" r="2"/><circle cx="14" cy="10.5" r="2"/><path d="M12 12.5V22M12 18c1-3 3-4 5-4 0 3-2 4-5 4"/>',
  'star-outline': '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
}

const SF_NAME = /^[a-z0-9]+(\.[a-z0-9]+)*$/

// Any table alias, or any name shaped like an SF Symbol (`ellipsis`, `play.fill`); unknown ones fall back on load error.
// The project's own icon table (its schema's iconGlyphs: name → SF Symbol), which is what its
// native apps draw; a host page sets it before rendering. It wins over the generic table.
function projectSf(name) {
  const g = globalThis.__MATCH_ICON_GLYPHS__
  return g && typeof g === 'object' ? g[name] : undefined
}

function sfNameOf(name) {
  const own = projectSf(name)
  if (own) return own
  if (SF_SYMBOLS[name]) return SF_SYMBOLS[name]
  return typeof name === 'string' && SF_NAME.test(name) ? name : null
}

export function hasIcon(name) {
  return Boolean(sfNameOf(name) || Object.prototype.hasOwnProperty.call(P, name))
}

function legacyIcon(name, pt, wrap) {
  if (!Object.prototype.hasOwnProperty.call(P, name)) {
    wrap.className += ' m-icon-missing'
    wrap.textContent = '?' + name
    wrap.title = 'Missing icon: ' + name
    return wrap
  }
  wrap.style.width = pt + 'px'
  wrap.style.height = pt + 'px'
  wrap.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    P[name] +
    '</svg>'
  return wrap
}

export function createIcon(name, { rot, tone, size = 18, weight = 'semibold' } = {}) {
  const wrap = document.createElement('span')
  wrap.className = 'm-icon' + (tone ? ' m-tone-' + tone : '')
  const sfName = sfNameOf(name)

  if (sfName) {
    wrap.classList.add('m-icon-sf')
    wrap.style.position = 'relative'
    wrap.style.display = 'inline-block'
    wrap.style.width = 'fit-content'
    wrap.style.height = 'fit-content'
    wrap.style.verticalAlign = 'middle'

    const url = `/__sf/${encodeURIComponent(sfName)}.png?pt=${encodeURIComponent(size)}&weight=${encodeURIComponent(weight)}`
    const img = document.createElement('img')
    img.alt = ''
    img.setAttribute('aria-hidden', 'true')
    img.style.cssText = 'visibility:hidden;display:block;border:0;pointer-events:none'
    // The service always returns 3x pixels. A src fallback would advertise
    // the same image as a 1x candidate on standard-density screens.
    img.srcset = `${url} 3x`

    const mask = document.createElement('span')
    mask.setAttribute('aria-hidden', 'true')
    mask.style.cssText = 'position:absolute;inset:0;background:currentColor;pointer-events:none'
    mask.style.webkitMaskImage = `url("${url}")`
    mask.style.maskImage = `url("${url}")`
    mask.style.webkitMaskSize = '100% 100%'
    mask.style.maskSize = '100% 100%'
    mask.style.webkitMaskRepeat = 'no-repeat'
    mask.style.maskRepeat = 'no-repeat'
    mask.style.webkitMaskPosition = 'center'
    mask.style.maskPosition = 'center'

    img.onerror = () => {
      wrap.classList.remove('m-icon-sf')
      wrap.textContent = ''
      wrap.style.position = ''
      wrap.style.display = ''
      wrap.style.verticalAlign = ''
      legacyIcon(name, size, wrap)
      if (rot != null) wrap.style.transform = `rotate(${rot}deg)`
    }
    wrap.append(img, mask)
  } else {
    legacyIcon(name, size, wrap)
  }

  if (rot != null) {
    wrap.style.transform = `rotate(${rot}deg)`
  }
  return wrap
}
