# Uploader Design System v2

The approved product direction is **Emerald / Deep Forest / Rounded / Compact / Rich Motion**.

## Design principles

- **Emerald is the product/action color.** Use it for primary actions, active navigation, selected filters, progress and positive emphasis. Do not use it as a substitute for destructive or warning colors.
- **Deep Forest is the dark canvas.** Use layered green-charcoal surfaces rather than pure black. Keep borders visible and secondary text readable.
- **Rounded geometry is consistent.** Small controls use compact radii; cards and dialogs use larger radii. Avoid mixing sharp and pill-shaped containers without semantic reason.
- **Compact is an information-density choice, not a typography reduction.** Tighten vertical rhythm, card padding and table spacing while preserving readable font sizes and usable hit targets.
- **Rich motion is purposeful.** Use short entrance transitions, subtle hover elevation, responsive feedback and progress cues. Respect `prefers-reduced-motion`.

## Core tokens

| Token | Light | Dark |
|---|---|---|
| Canvas | `#F5F8F6` | `#0E1916` |
| Surface | `#FFFFFF` | `#15231E` |
| Raised surface | `#FBFDFC` | `#1A2B24` |
| Muted surface | `#EDF4F0` | `#20372D` |
| Text | `#172923` | `#EDF6F0` |
| Secondary text | `#63766D` | `#A5B9AE` |
| Border | `#DCE8E1` | `#2A4035` |
| Primary | `#087F5B` | `#28A879` |
| Primary hover | `#066849` | `#3CBD8E` |
| Danger | `#C13F48` | `#FF8585` |
| Warning | `#A66A12` | `#F0C36F` |
| Info | `#2563A8` | `#8BBCFF` |

CSS custom properties live in `apps/web/src/app/uploader-redesign.css`. The final v2 block is authoritative and intentionally overrides earlier legacy theme layers.

## Action semantics

- **Primary / emerald:** create, save, upload, submit, confirm.
- **Secondary / neutral:** cancel, back, close, low-emphasis actions.
- **Danger / red:** delete, revoke, block, destructive confirmation.
- **Warning / amber:** expiry, attention required, irreversible caution.
- **Info / blue:** details, help, informational navigation.
- **Success / green:** completed state and positive confirmation.

A page should have one visually dominant primary action per decision area. Destructive actions must never be styled as primary emerald actions.

## Dialogs and overlays

- Form dialogs use a clear title, concise description, grouped fields and a stable footer.
- Confirmation dialogs are short and name the consequence explicitly.
- Destructive confirmations place the destructive action in the danger color and the cancel action in neutral styling.
- Long dialogs scroll internally; their action footer remains visible.
- Popovers and menus use the same surface, border, radius and elevation tokens.
- Keyboard focus remains visible; Escape closes only when doing so will not silently discard important user input.

## Density and motion

- Compact mode reduces whitespace and card padding, not text size or essential control targets.
- Motion uses the shared timing/easing tokens. Entrance and hover effects should communicate hierarchy or state, never delay task completion.
- Every motion-heavy interaction has a reduced-motion fallback.

## Accessibility and responsive behavior

- Maintain readable contrast in both themes.
- Use visible keyboard focus and preserve semantic button/link behavior.
- Keep mobile targets comfortably tappable and allow wide tables to scroll horizontally.
- Theme changes must update the document theme attribute and persist through the existing theme preference mechanism.


## Product-wide visual refinement

- The desktop sidebar now supports a compact icon rail and expanded navigation using the existing hamburger control; mobile retains the slide-in navigation drawer.
- Sidebar active states, grouped labels, brand area, user identity and collapsed tooltips have a unified visual hierarchy.
- Dashboard cards and existing activity/breakdown charts receive layered surfaces, modern gradients, animated bars, hover feedback and improved legends.
- Contextual/three-dot menus, profile menu surfaces and destructive menu actions receive consistent interaction states.
- Date inputs and supported calendar widgets receive Persian RTL-friendly visual styling, selected/today states and emerald focus/hover treatment.
- Responsive typography and spacing are tuned for compact workspaces across desktop, tablet and mobile.
- These changes are visual/layout refinements only; no business workflow or API behavior is intentionally changed.

**Calendar limitation:** styling alone cannot convert a browser-native Gregorian date input into a true Jalali calendar. This pass styles native date controls and any existing calendar widget; introducing a real Jalali date picker requires a dedicated calendar component and date conversion behavior, which is intentionally outside this visual-only pass.


## Jalali date picker

The shared `JalaliDatePicker` renders a real Persian-calendar month grid using the browser's `Intl` Persian calendar implementation. Users navigate Jalali months and select Persian day numbers; the component emits a stable `YYYY-MM-DD` Gregorian ISO date so existing API contracts, filtering, and timestamp persistence remain unchanged. Date-only fields and the date portion of review deadlines use this component; time remains a separate time control. No new runtime dependency is required.
