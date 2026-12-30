import { accents, bulbs, draw, hiddenBulbs, numbers, outputs, pack, reflectedRun, rgb } from "./geometry.js";
import {
  changePalette, colourLevel, colourWord, combinations, compass, facing, fingerprint,
  groupTitle, overlaps, planSelection, setColourLevel, turn,
} from "./designer.js";
import { hasMotion, selectElevation } from "./scene.js";
import { cameraControls, designerStyles, drawSite, icon, paintPreview, showThumbnail, stopPainting } from "./preview.js";
import { bulbRanges, suggestedZones, uniqueZoneName, zoneForGroup, zoneLink, zoneSections } from "./show_zones.js";

import {
  arrange, coverage, distanceScale, editBulbs, elevation, heightLimited, helpPage, placeOnSide, profile, reshape, retarget,
  sectionName as runName, setLow, setSlope, setupStyles, sideOffsets, sides, splitSection,
} from "./setup.js";

export const styles = `
  ${designerStyles}
  [hidden] {display:none!important}
  nav,.actions,.tiles,.inline {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  nav {margin:0 0 20px;gap:4px;border-bottom:1px solid var(--line)}
  nav button {border-bottom:3px solid transparent;border-radius:0}
  nav button[aria-current] {border-color:currentColor;color:var(--primary-text-color,#14283b)}
  button {justify-content:center;border-radius:10px;padding:8px 12px;line-height:1.28;overflow-wrap:anywhere}
  button:hover {text-decoration:none;background:color-mix(in srgb,currentColor 7%,transparent)}
  button.primary {background:#087166;color:white}
  button.remove {color:var(--error-color,#ad3834)}
  button[aria-pressed=true] {background:#154663;color:#fff}
  button:disabled {opacity:.5;cursor:default}
  #workspace {overflow-wrap:anywhere}
  .actions {margin:12px 0}
  .actions button {border:1px solid var(--line)}
  .bulb-dialog.visual-select {width:min(95vw,840px);max-height:95dvh}
  .visual-select canvas {display:block;width:100%;height:clamp(130px,38dvh,430px);border-radius:12px;
    background:#091528;touch-action:none;cursor:crosshair;margin-block:8px}
  .visual-select select {flex:1;min-width:80px;margin:0}
  .visual-select button {border:1px solid var(--line);min-width:42px}
  .visual-select .zone-runs {margin-block:10px}
  .visual-select .actions:last-child {display:grid;grid-template-columns:1fr 1fr}
  .visual-select .actions button {padding-inline:6px}
  @media(min-width:550px){.visual-select .actions:last-child{grid-template-columns:repeat(4,1fr)}}
  .visual-select [aria-pressed=mixed] {border-color:#cd8d14;color:#a56501}
  .zone-heading [data-action=starZone] {font-size:1.45rem;align-self:end;margin-bottom:9px}
  .editor-actions {display:flex;align-items:center;gap:6px;margin-bottom:10px}
  .editor-actions > :first-child {margin-right:auto}
  .editor-actions h1 {margin-bottom:0;font-size:1.35rem}
  button.commit {position:relative;border:1px solid var(--line);min-width:44px;gap:6px}
  button.commit:disabled {opacity:1;background:#e6ebed;color:#65727c}
  button.commit.pending::after {content:"";width:9px;height:9px;border-radius:50%;position:absolute;
    top:-2px;right:-2px;border:2px solid var(--card-background-color,white);background:#ffbb32}
  .bulb-dialog.save-show {width:min(92vw,390px);overflow-wrap:anywhere}
  .save-show p {font-size:.96rem;line-height:1.45;margin:10px 0 14px}
  .save-show form {display:grid;gap:8px}
  .save-show button {width:100%}
  button.commit[aria-busy] .glyph {animation:saving 1s infinite linear}
  @keyframes saving {to{transform:rotate(360deg)}}
  .site-north {position:relative}
  .site-north b {position:absolute;top:8px;left:12px;color:white;font-size:.85rem}
  @media(max-width:680px){.commit span {display:none}.editor-actions button {padding-inline:9px}}
  .setup-list > div {display:flex;align-items:center;gap:3px;padding:9px 0;border-bottom:1px solid var(--line)}
  .setup-list span {flex:1;min-width:0}
  .setup-list small {display:block;color:var(--muted)}
  .setup-list button {width:44px}
  .zone-list {margin:12px 0}
  .zone-list button {width:100%;justify-content:space-between;text-align:left;gap:12px}
  .zone-list button > span:last-child {flex:none;white-space:nowrap}
  .zone-list small {font-size:.85rem;color:var(--muted);font-weight:400;display:block}
  .zone-list button + button {border-top:1px solid var(--line)}
  .zone-runs {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,205px),1fr));gap:5px}
  .zone-runs label {padding:5px 9px;border:1px solid var(--line);border-radius:10px;cursor:pointer}
  .zone-runs input {flex:none}
  .members h3 {margin:10px 0 4px;font-size:.88rem;color:var(--muted)}
  .member-line {display:flex;gap:2px;align-items:center;border-bottom:1px solid var(--line)}
  .member-line button {padding:6px;min-width:42px}
  .member-line .part-focus {flex:1;text-align:left;justify-content:start;color:inherit;min-width:0}
  .member-line .part-focus span {min-width:0;overflow-wrap:anywhere}
  .member-line .part-focus small {display:block;color:var(--muted)}
  .member-line .part-focus[aria-current] {border-left:4px solid #087166;background:color-mix(in srgb,#087166 10%,transparent)}
  .members .offer {border:1px solid var(--line);color:var(--primary-color,#00697b);margin:6px 0}
  .transfer p {margin:10px 0}
  .transfer .impact {border-top:1px solid var(--line);padding-block:10px}
  .transfer small {display:block;color:var(--muted)}
  .zone-choices {max-height:52dvh;overflow:auto;margin:10px 0}
  .zone-choices h3 {margin:10px 0 4px}
  .zone-choices label:has(:disabled) {opacity:.65}
  .zone-choices small {display:block;color:var(--muted)}
  .selection-tools > summary {font-weight:600;padding:12px 0}
  .selection-tools {border-top:1px solid var(--line)}
  .bulb-grid {display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:5px;margin:12px 0}
  .bulb-grid button {position:relative;border:1px solid var(--line);padding:3px;font-size:.89rem}
  .bulb-grid [aria-current] {outline:2px solid var(--primary-color,#008279);outline-offset:1px}
  .bulb-grid button:disabled {text-decoration:line-through}
  .bulb-grid button[data-custom]::after {content:"";position:absolute;top:4px;right:4px;
    width:5px;height:5px;border-radius:50%;background:#ffda86}
  .bulb-page {display:grid;grid-template-columns:44px 1fr 44px;align-items:end;gap:8px}
  .bulb-page label {margin:0}
  .bulb-page input {text-align:center}
  .bulb-page button {border:1px solid var(--line)}
  .bulb-dialog .adjust {display:flex;align-items:end;gap:8px}
  .adjust label {margin:0}
  .adjust .percentage {flex:1;min-width:0}
  .adjust button {border:1px solid var(--line)}
  .zone-runs label:has(:checked,:indeterminate) {border-color:var(--primary-color,#00697b)}
  .zone-status {border-left:4px solid #ba8629;background:var(--primary-background-color,#f4f6fa);
    border-radius:8px;padding:10px 12px;margin:12px 0}
  .zone-status[data-state="Linked"] {border-color:#159879}
  .zone-status[data-state="Static only"] {border-color:#428ec2}
  .zone-status p {margin:3px 0 0}
  .zone-status code {display:block;user-select:all;margin-top:5px;overflow-wrap:anywhere}
  .zone-status .actions {margin-bottom:0}
  .zone-heading,.zone-link {display:flex;align-items:center;gap:10px}
  .zone-heading label,.zone-status {flex:1;min-width:0}
  .zone-heading output {font-variant-numeric:tabular-nums;font-weight:600;margin-top:1.5rem}
  .zone-link button[data-action="checkZones"] {width:44px;margin:8px 0;border:1px solid var(--line)}
  .zone-link:has(.zone-status:empty) {justify-content:end}
  .paper,.tile {background:var(--card-background-color,#fff);border-radius:16px;border:1px solid var(--line);padding:16px;margin-bottom:12px}
  .tile {margin:0;flex:1 1 230px;min-width:0}
  .paper h2,.tile h3 {margin-bottom:6px}
  .tile p,.help,.number {font-size:.9rem;color:var(--muted);margin:4px 0 10px}
  .number {font: .83rem ui-monospace,monospace;user-select:all}
  .tile details {font-size:.86rem;color:var(--muted)}
  summary {cursor:pointer;padding:6px 0}
  .guide {border:1px solid var(--line);background:var(--primary-background-color,#f4f6fa);
    border-radius:12px;margin:12px 0;padding:8px 12px}
  .guide summary {font-weight:600}
  .guide output {display:block;font-size:.9rem;overflow-wrap:anywhere;margin:8px 0}
  .guide .strip {display:flex;gap:2px;background:#10243b;border-radius:8px;padding:12px 6px}
  .strip i {height:10px;border-radius:3px;background:#456277;flex:1}
  .strip i.on {background:#ffe399;box-shadow:0 0 6px #ffc04f85}
  .tile .actions {margin-bottom:0}
  .badge {font-size:.8rem;padding:3px 9px;border-radius:15px;color:var(--primary-color,#00697b);
    background:color-mix(in srgb,currentColor 10%,transparent)}
  .tiles {align-items:stretch}
  .tile {display:flex;flex-direction:column}
  .tile > .actions {margin-top:auto}
  .tile .inline h3 {margin:0}
  .home {display:grid;gap:12px;container-type:inline-size}
  .home .paper {margin:0}
  .now,.calendar,.calendar > div,.stats,.stats button,.progress button {display:flex;align-items:center;gap:12px}
  .now {justify-content:space-between;margin-bottom:16px}
  .now h2 {margin:2px 0;font-size:1.4rem;letter-spacing:-.02em}
  .now small,.calendar small,.now span,.progress strong {color:var(--muted);font-size:.91rem}
  .now span[role="timer"] {display:block;font-variant-numeric:tabular-nums}
  .now .power {border-radius:50%;width:54px;height:54px;flex:none}
  .power .glyph {width:24px;height:24px}
  .manual {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
  .manual select {margin:0;min-width:0;text-overflow:ellipsis}
  .manual > button {grid-row:1}
  .manual .primary {grid-column:2}
  [data-stage-picker] {grid-column:1/-1;display:flex;gap:8px}
  [data-stage-picker]:empty {display:none}
  .calendar {align-items:start}
  .calendar > div {flex:1;min-width:0}
  .calendar strong {display:block}
  .calendar .glyph {color:var(--primary-color,#00697b)}
  .stats button {flex:1;min-width:0;border:1px solid var(--line);border-radius:16px;
    background:var(--card-background-color,#fff);padding:16px}
  .stats strong {margin-left:auto;font-size:1.2rem}
  .progress {padding:6px}
  .progress button {width:100%;justify-content:flex-start;text-align:left}
  .progress span {color:var(--primary-text-color,#192537);flex:1}
  .progress progress {display:block;width:calc(100% - 60px);height:6px;margin:0 16px 4px 44px;accent-color:#098575}
  .progress .warning {color:var(--warning-color,#a4520a)}
  @container (max-width:510px) {
    .calendar {flex-direction:column}
    .stats,.stats button {gap:6px}
    .stats button {padding:11px 8px}
  }
  @container (max-width:350px) {
    .stats .glyph {display:none}
    .progress button {gap:6px;padding-inline:6px}
  }
  .member {border-top:1px solid var(--line);padding:10px 0}
  .member .actions {margin:6px 0 0}
  .ha-settings {border-top:1px solid var(--line);margin-top:12px}
  .ha-settings summary {display:flex;align-items:center;gap:10px;min-height:58px;list-style:none}
  .ha-settings summary::-webkit-details-marker {display:none}
  .ha-settings summary span {flex:1;min-width:0;font-weight:600}
  .ha-settings small {display:block;font-weight:400;color:var(--muted);overflow-wrap:anywhere}
  .ha-settings summary .glyph:first-child {color:var(--primary-color,#00697b)}
  .ha-settings[open] summary .glyph:last-child {transform:rotate(180deg)}
  .ha-settings .permissions {display:flex;gap:0 20px;flex-wrap:wrap}
  .ha-attribute {display:grid;grid-template-columns:minmax(0,1fr) minmax(100px,35%);
    align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)}
  .ha-attribute label,.ha-attribute input,.ha-attribute select {margin:0}
  .ha-attribute .check {min-height:24px;overflow-wrap:anywhere}
  .ha-attribute small {margin-top:3px;white-space:pre-wrap}
  .ha-attribute strong {overflow-wrap:anywhere}
  .inline {justify-content:space-between;margin-bottom:10px}
  .inline h1 {margin:0}
  .form {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(136px,100%),1fr));gap:10px}
  label {font-weight:520;font-size:.91rem;display:block;min-width:0;margin:9px 0}
  input,select {display:block;background:var(--card-background-color,#fff);font:inherit;font-size:16px;
    color:inherit;border-radius:10px;border:1px solid var(--line);width:100%;min-height:44px;
    padding:8px;margin-top:5px;accent-color:#098575}
  label.check {display:flex;align-items:center;gap:10px;min-height:44px;margin:0}
  input[type=checkbox] {height:20px;width:20px;margin:0}
  input[type=color] {padding:4px;cursor:pointer}
  .palette-row {display:flex;align-items:center;gap:2px;border-bottom:1px solid var(--line);min-height:50px}
  .palette-row button {min-width:36px;min-height:44px;padding:4px}
  .palette-row .palette-edit {flex:1;min-width:0;justify-content:start;gap:9px;color:inherit}
  .palette-edit strong {font-size:.91rem;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .palette-edit output {margin-left:auto;font-variant-numeric:tabular-nums}
  .palette-edit i {display:block;width:32px;height:28px;border-radius:8px;border:1px solid #93a3ad;flex:none}
  .palette-row .handle {cursor:grab;touch-action:none;padding:0;min-width:26px;color:var(--muted)}
  .handle .glyph {stroke-width:3}
  .palette-row.dragging {opacity:.6}
  .palette-row.drop {outline:2px solid #28978e;border-radius:9px}
  .palette-editor {padding:10px;border:1px solid var(--line);border-radius:10px;margin:6px 0 10px}
  .palette-editor .actions {margin:0}
  .palette-editor .actions button {flex:1}
  .palette-editor .channels {display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:8px}
  .palette-editor .channels input {padding:6px}
  @media(max-width:480px) {
    .palette-row .palette-edit {gap:6px}
    .palette-edit strong {font-size:.83rem}
    .palette-edit .glyph {display:none}
    .palette-row .palette-edit {padding-inline:0}
  }
  .swatch {display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:end}
  .swatch label {flex:1;min-width:0;margin:4px 0}
  .swatch button {margin-bottom:4px}
  .swatch button.remove {font-size:.87rem;padding-inline:6px}
  .colour-strip {display:flex;align-items:center;gap:2px;overflow-x:auto;margin:2px 0 8px}
  .colour-strip button {flex:0 0 42px;height:44px;padding:5px;font-size:1.55rem}
  .colour-strip span {display:block;width:29px;height:29px;border-radius:50%;border:1px solid #8299aa}
  .colour-strip button[aria-pressed=true] {background:none;color:var(--primary-text-color,#10243b)}
  .colour-strip button[aria-pressed=true] span {outline:2px solid currentColor;outline-offset:2px}
  .colour-strip .saved {border-left:1px solid var(--line);border-radius:0}
  .percentage {position:relative;display:block}
  .percentage input {padding-right:32px;appearance:textfield}
  .percentage input::-webkit-inner-spin-button {appearance:none}
  .percentage label {position:relative}
  .percentage label::after {content:"%";position:absolute;bottom:13px;right:12px;color:var(--muted);pointer-events:none}
  .show-title,.show-filters,.show-row,.show-season {display:flex;align-items:center;gap:10px}
  .show-title output {font-size:.95rem;color:var(--muted);font-variant-numeric:tabular-nums}
  .category-heading {font-weight:600;padding-left:2px}
  .category-heading[aria-expanded]::before {content:"▸";margin-right:6px}
  .category-heading[aria-expanded=true]::before {content:"▾"}
  .show-filters {margin:14px 0}
  @media(max-width:650px) {
    .show-filters:has(#show-category) {display:flex;flex-wrap:wrap}
    .show-filters:has(#show-category) label {flex:1 0 100%}
    .show-filters:has(#show-category) select {flex:1;min-width:0;max-width:none}
  }
  .show-filters label {position:relative;margin:0;flex:1}
  .show-filters .glyph {position:absolute;left:12px;top:13px;color:var(--muted);pointer-events:none}
  .show-filters input {padding-left:38px;margin:0}
  .show-filters select {margin:0;width:32%;max-width:228px;text-overflow:ellipsis}
  .show-list {list-style:none;padding:0;margin:0;background:var(--card-background-color,#fff);
    border:1px solid var(--line);border-radius:16px;overflow:hidden}
  .show-row {padding-right:6px;gap:4px}
  .show-row:not([hidden]) ~ .show-row {border-top:1px solid var(--line)}
  .show-open {flex:1;min-width:0;text-align:left;gap:14px;color:inherit;justify-content:flex-start;
    padding:12px 12px 12px 16px;border-radius:0;outline-offset:-3px}
  .show-thumb {flex:none;width:64px;height:auto;margin:0;background:linear-gradient(150deg,#18344b,#091627);border-radius:9px}
  .show-copy {min-width:0;flex:1}
  .show-copy strong {display:block;font-size:1rem;font-weight:620}
  .show-copy small,.show-season {font-size:.86rem;line-height:1.4;font-weight:400;color:var(--muted)}
  .show-copy small {display:block;margin-top:3px}
  .show-season {gap:6px;max-width:32%}
  .show-season .glyph {width:17px;color:var(--primary-color,#00697b)}
  .show-row [data-action="showPreview"] {border:1px solid var(--line);min-width:44px}
  .show-more {width:44px;color:var(--muted)}
  .show-more .glyph {stroke-width:3.7}
  .show-options {inset:auto;margin:0;position:fixed;max-height:calc(100dvh - 16px);
    width:min(252px,100vw - 16px);background:var(--card-background-color,#fff);color:inherit;
    border:1px solid var(--line);border-radius:12px;box-shadow:0 6px 24px #0002;padding:6px}
  .show-options button {width:100%;justify-content:flex-start}
  .show-options .remove {border:0}
  .no-matches {text-align:center;margin:32px 0;color:var(--muted)}
  .no-matches button {margin:auto}
  .show-browser {container-type:inline-size}
  .power {min-width:44px;padding:8px;border:1px solid var(--line)}
  .power[aria-pressed=true] {background:#087166}
  .everyday-row {display:grid;grid-template-columns:minmax(0,1fr) 82px;gap:8px;align-items:center;margin:10px 0}
  .everyday-row .percentage {align-self:end}
  .everyday-row:has(.edit-member) {grid-template-columns:minmax(0,1fr) 72px 44px}
  .edit-member {align-self:end;padding:6px}
  .stage-speed {grid-column:1/3;display:flex;align-items:center;gap:8px;color:var(--muted)}
  .stage-speed label {width:82px}
  .stage-speed input {margin:0}
  .stage-item {display:grid;grid-template-columns:minmax(0,1fr) repeat(3,44px);gap:4px;align-items:center;margin:14px 0}
  .stage-item label,.stage-item input {margin:0}
  .stage-item small {grid-column:1/-1;color:var(--muted)}
  .stage-item code {user-select:all}
  .everyday-head {display:flex;gap:8px;align-items:center;justify-content:space-between;margin-bottom:12px}
  .everyday-head h1 {margin:0}
  .everyday-head button {border:1px solid var(--line)}
  @media(max-width:490px) {
    .everyday-head {display:grid;grid-template-columns:1fr 1fr}
    .everyday-head h1 {grid-column:1/-1}
  }
  .stage-item button {padding:6px;border:1px solid var(--line)}
  .stage-item [data-action="stageUp"] .glyph {transform:rotate(180deg)}
  .stage-choice {position:relative;display:block;margin-top:5px}
  .stage-choice select {position:absolute;inset:0;margin:0;height:100%;opacity:0;cursor:pointer}
  .stage-choice .run-label {font-weight:500;justify-content:start;text-align:left;padding:7px 26px 7px 9px}
  .stage-choice .glyph {position:absolute;top:50%;right:5px;transform:translateY(-50%);pointer-events:none}
  .stage-choice select:focus-visible + .run-label {outline:2px solid var(--primary-color,#00697b)}
  .everyday-row label {margin:0}
  .everyday-row select,.everyday-tools select {text-overflow:ellipsis;min-width:0}
  .everyday-row input {padding-right:22px}
  .everyday-tools {display:flex;align-items:end;gap:8px}
  .everyday-tools label {flex:1;margin-bottom:0}
  @media(max-width:380px) {
    .everyday-row {grid-template-columns:minmax(0,1fr) 72px;gap:4px}
    .everyday-row input {padding-left:4px}
  }
  @container (max-width:580px) {
    .show-row {gap:0;padding:0}
    .show-open {padding:10px;gap:10px;flex-wrap:wrap;row-gap:2px}
    .show-thumb {width:50px}
    .show-copy strong {font-size:.95rem}
    .show-copy small,.show-season {font-size:.81rem}
    .show-season {max-width:100%;width:100%;padding-left:60px}
    .show-detail {display:none}
    .show-row [data-action="showPreview"] {border:none}
    .show-row [data-action="showPreview"] span {display:none}
    .show-filters {gap:6px}
    .show-filters select {width:44%;padding-inline:7px}
    .show-filters input {padding-left:31px}
    .show-filters .glyph {left:8px}
  }
  @container (max-width:340px) {
    .show-thumb {width:40px}
    .show-open {padding-inline:7px;gap:7px;row-gap:0}
    .show-season {padding-left:47px}
    .show-filters {display:grid;grid-template-columns:1fr}
    .show-filters select {max-width:none;width:100%}
  }
  canvas {width:100%;display:block;background:linear-gradient(160deg,#10243b,#153c51);border-radius:14px}
  .paper .scope-bar {margin:12px 0}
  /* Keep the native menu and let long map labels wrap between the arrows. */
  .paper .scope-menu select {position:absolute;inset:0;height:100%;opacity:0}
  .run-label {display:flex;align-items:center;justify-content:center;min-height:44px;
    background:var(--card-background-color,#fff);border:1px solid var(--line);border-radius:10px;
    padding:7px 28px;text-align:center;font-weight:650;line-height:1.25;pointer-events:none}
  .scope-menu select:focus-visible + .run-label {outline:2px solid var(--primary-color,#00697b)}
  #session:not(:empty),#message:not(:empty) {display:block;padding:12px 14px;background:#12374c;color:white;border-radius:12px;margin:10px 0 14px;overflow-wrap:anywhere}
  #message.problem:not(:empty) {background:#882c31}
  #session:not(:empty) {position:sticky;top:8px;z-index:2;box-shadow:0 6px 14px #0002}
  #session button {color:#fff;border:1px solid #fff6;margin-left:6px}
  #session .idle-warning {color:#ffda8f}
  @media (max-width:410px) {
    nav button {flex:auto;padding:6px 4px;font-size:.88rem}
    .paper,.tile {padding:13px}
    .actions button {flex:auto}
  }
  ${setupStyles}
`;

const escape = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const button = (label, action, arg = "", kind = "", selected = null) =>
  `<button type="button" class="${kind}" data-action="${action}" data-arg="${escape(arg)}"${selected === null ? "" : ` aria-pressed="${selected}"`}>${escape(label)}</button>`;
const duplicateButton = (label, action, arg) =>
  `<button class="duplicate" type="button" data-action="${action}" data-arg="${escape(arg)}"
    title="${escape(label)}" aria-label="${escape(label)}">${icon("copy")}</button>`;
function copyName(original, names) {
  const taken = new Set(names.map((n) => n.toLowerCase()));
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? " (copy)" : ` (copy ${i})`;
    const name = Array.from(original).slice(0, 80 - suffix.length).join("").trimEnd() + suffix;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

const id = () =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const sum = (counts) => counts.reduce((a, b) => a + b, 0);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hint = (message) => `<p class="help">${escape(message)}</p>`;
function effectIssue(device) {
  if (!device || (!device.firmware && (device.available === false || device.lan === false)))
    return "Controller unavailable locally. Check Wi-Fi and Allow Local Commands.";
  if (!device.firmware) return "Could not read firmware locally. Check the LAN connection and refresh.";
  return device.firmware === "1.1.5" ? "" :
    `Hub2 firmware ${device.firmware} is unsupported for LAN effects. Use Static or firmware 1.1.5.`;
}
const actions = (...items) => `<div class="actions">${items.join("")}</div>`;
const idleWarning = () => `<button type="button" class="idle-warning" data-action="extend" hidden
  title="Preview ending soon. Extend for 15 minutes." aria-label="Extend">${icon("warning")}Extend</button>`;
const tabs = ["Home", "Shows", "Schedules", "Setup", "Help"];
const tabIcons = { Home: "everyday", Shows: "bulbs", Schedules: "calendar", Setup: "settings", Help: "help" };

export function nextSeason(schedules, today) {
  const upcoming = [];
  for (const item of Object.values(schedules)) {
    if (!item.start || item.enabled === false) continue;
    let date = item.start;
    if (item.annual) {
      const year = Number(today.slice(0, 4));
      for (let y = year; y <= year + 8; y++) {
        const candidate = y + item.start.slice(4);
        if (candidate > today && new Date(candidate).toISOString().startsWith(candidate)) {
          date = candidate;
          break;
        }
      }
    }
    if (date > today) upcoming.push({ name: item.name, date });
  }
  return upcoming.sort((a, b) => a.date.localeCompare(b.date))[0];
}

// Categories are for browsing only. Saved groups retain the original native effect ID.
const stationary = new Set([
  "accent", "eyeball", "fade", "flicker", "glitch", "glitter", "isofade",
  "motionless", "multipulse", "pulse", "starry", "sway", "tremor",
]);
const modeOf = (effect) => !effect ? "Static" : stationary.has(effect) ? "Stationary" : "Moving";
const effectDefaults = {
  fireworks: { count: 1, rocket_color: 0xffffff, travel: 50 },
  tremor: { intensity: 50 },
};
const colourValue = (group, key) => key === "rocket" ? group.effect_settings.rocket_color
  : key === "background" ? group.background ?? 0 : group.colors[key];
const effectName = (effect) => ({ isofade: "IsoFade", multipulse: "Multi Pulse" })[effect]
  ?? effect.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
const display = (value) => Number(value.toFixed(2));
const asPercent = (level) => Math.round(level * 100 / 255);
const percent = (level) => `${asPercent(level)}%`;
const asLevel = (value) => {
  if (value < 0 || value > 100) throw Error("Choose a brightness from 0 to 100%.");
  return Math.round(value * 255 / 100);
};
const presets = [
  ["Warm white", pack("#ffa65a", 96)], ["Natural white", pack("#000000", 255)],
  ["Cool white", pack("#a3cfff", 112)], ["Amber", pack("#ff8000", 0)], ["Off", 0],
];
const groupName = (group, index) => group.name.trim() || `Group ${index + 1}`;
const bulbCount = (count) => `${count} bulb${count === 1 ? "" : "s"}`;
function sectionLabels(sections, unmapped) {
  const labels = [];
  for (const [i, { run, count, all }] of sections.entries()) {
    if (count) labels.push(runName(run, i) + (all ? "" : ` (${bulbCount(count)})`));
  }
  if (unmapped) labels.push(`${unmapped} unmapped`);
  return labels.join(" · ");
}

// The editor always works with a list. Keep the original wire document for
// single selections, including optional fields and exact channel values.
const parts = (group) => group.targets ?? [group];
const controllerCount = (show) => new Set(show.groups.flatMap(parts).map((t) => t.controller)).size;
const searchText = (text) => text.toLocaleLowerCase().replace(/[’']/g, "").trim();
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const layoutFirstZone = layout => layout.show_zones?.length
  ? layout.show_zones.indexOf([...layout.show_zones].sort(compareZones)[0]) : 0;
const zoneTitle = zone => (zone.favourite ? "★ " : "") + (zone.name.trim() || "Unnamed zone");
const compareZones = (a, b) => Number(!!b.favourite) - Number(!!a.favourite) || byName.compare(a.name, b.name);

function showRow(section, key, show, schedules) {
  const shared = section === "shows";
  const links = shared ? schedules.filter(([, preset]) => preset.shows.includes(key)) : [];
  const seasons = links.map(([, s]) => s.name + (s.enabled === false ? " (manual)" : "")).join(" · ");
  // Shorten only a prefix already visible in this row. Keep the full name for search and editing.
  const prefix = links.flatMap(([, s]) => [s.name + " · ", s.name + " - "])
    .find((text) => show.name.startsWith(text));
  const title = prefix && show.name.slice(prefix.length).trim() || show.name;
  const effects = [...new Set(show.groups.map((g) => g.animation ? effectName(g.animation) : "Static"))].join(", ");
  const count = controllerCount(show);
  const detail = `${show.groups.length} ${show.groups.length === 1 ? "group" : "groups"} · ${count} ${count === 1 ? "controller" : "controllers"}`;
  const name = escape(show.name);
  const menu = `options-${section}-${escape(key)}`;
  const search = searchText([show.name, effects, ...show.groups.map((g) => g.name), seasons].join(" "));
  return {
    title, category: show.category ?? "",
    html: `<li class="show-row" data-query="${escape(search)}" data-presets="${escape(links.map(([id]) => id).join(" "))}">
      <button type="button" class="show-open" data-action="${section}" data-arg="${escape(key)}"
        aria-label="Open ${name}" aria-description="${escape([effects, detail, seasons].filter(Boolean).join(" · "))}" title="${name}">
        ${showThumbnail(show.groups)}
        <span class="show-copy"><strong>${escape(title)}</strong>
          <small>${escape(effects)}<span class="show-detail">${effects ? " · " : ""}${detail}</span></small></span>
        ${seasons ? `<span class="show-season">${icon("calendar")}${escape(seasons)}</span>` : ""}
      </button>
      <button type="button" data-action="showPreview" data-arg="${section}/${escape(key)}"
        title="Preview ${name}" aria-label="Preview ${name}">${icon("here")}<span>Preview</span></button>
      <button type="button" class="show-more" popovertarget="${menu}" aria-label="More actions for ${name}">
        ${icon("more")}</button>
      <div class="show-options" id="${menu}" popover="auto" role="group" aria-label="Actions for ${name}">
        ${button(shared ? "Duplicate show" : "Duplicate draft", "duplicateShow", section + "/" + key)}
        ${button("Delete", "delete", section + "/" + key, "remove")}
        ${shared && show.allow_direct !== false ? button("Copy automation ID", "copyId", key) : ""}
      </div>
    </li>`,
  };
}
const bulbTotal = (group) => sum(group.targets.map((t) => t.bulbs.length));

function editShow(show) {
  const copy = structuredClone(show);
  copy.groups = copy.groups.map((group) => {
    if (group.targets) return group;
    const { controller, counts, bulbs, zone, bulb_levels, ...style } = group;
    const target = { controller, counts, bulbs };
    if (zone !== undefined) target.zone = zone;
    if (bulb_levels) target.bulb_levels = bulb_levels;
    return { ...style, targets: [target] };
  });
  return copy;
}

function usesShow(schedule, key) {
  if (!key) return false;
  if (!schedule.lighting) return schedule.shows.includes(key);
  return schedule.lighting.profiles.some(profile =>
    Object.values(profile.stages).some(step => !step.hold && step.show === key));
}

function attributeValue(field, show, schedule) {
  // Match effective_properties, including explicit false, zero and empty text.
  const { key } = field;
  const describe = (value, source) => {
    const label = value === true ? "Yes" : value === false ? "No" : value === "" ? "Empty text" : value;
    return `${label} · ${source}`;
  };
  if (Object.hasOwn(show?.properties ?? {}, key)) return describe(show.properties[key], "Show");
  if (Object.hasOwn(schedule?.properties ?? {}, key)) return describe(schedule.properties[key], "Schedule");
  return Object.hasOwn(field, "default") ? describe(field.default, "Setup") : "Unset";
}

const showDocument = (show) => ({
  ...show,
  groups: show.groups.map(({ targets, ...style }, index) => ({
    ...style, name: groupName(style, index),
    ...(targets.length === 1 ? targets[0] : { targets }),
  })),
});

function selectBulbs(group, selection, levels = group.bulb_levels) {
  group.bulbs = selection;
  if (!levels) return;
  const keep = new Set(selection);
  const retained = Object.entries(levels).filter(([n]) => keep.has(Number(n)));
  if (retained.length) group.bulb_levels = Object.fromEntries(retained);
  else delete group.bulb_levels;
}

function visibleNative(device, runs) {
  const hidden = hiddenBulbs(runs);
  return Object.fromEntries(Object.entries(device?.native ?? {}).filter(
    ([, zone]) => !zone.bulbs.some((n) => hidden.has(n))));
}

function checkVisible(ids, runs) {
  const hidden = hiddenBulbs(runs);
  const blocked = ids.find((n) => hidden.has(n));
  if (blocked) throw Error(`Bulb ${blocked} is hidden. Choose visible bulbs only.`);
  return ids;
}

const blankShow = () => ({
  name: "",
  brightness: 180,
  allow_brightness: false,
  allow_speed: false,
  allow_direct: false,
  groups: [],
});

export class StudioEditor {
  constructor(root, request) {
    this.root = root;
    this.request = request;
    this.page = "Home";
    this.collapsed = new Set();
    this.categoryFilter = "";
    this.showQuery = "";
    this.scheduleFilter = "";
    this.main = root.querySelector("#workspace");
    this.help = root.querySelector("#help");
    this.status = root.querySelector("#message");
    this.banner = root.querySelector("#session");
    this.angle = 32;
    this.previewSize = new ResizeObserver(() => {
      if (["Setup", "Buildings"].includes(this.page)) this.paint(false);
      else this.paintDock();
    });
    this.bindings = [];
    this.main.addEventListener("pointerdown", e => {
      const handle = e.target.closest(".handle");
      if (!handle || e.button !== 0 || this.main.querySelector(":invalid")) return;
      const row = handle.closest(".palette-row");
      const rows = [...this.main.querySelectorAll(".palette-row[data-slot]")];
      handle.setPointerCapture(e.pointerId);
      let over;
      handle.onpointermove = event => {
        if (Math.abs(event.clientY - e.clientY) < 5 && !over) return;
        row.classList.add("dragging");
        over?.classList.remove("drop");
        over = rows.find(el => {
          const rect = el.getBoundingClientRect();
          return event.clientY >= rect.top && event.clientY <= rect.bottom;
        });
        over?.classList.add("drop");
        const host = this.root.host;
        const box = host.getBoundingClientRect();
        if (event.clientY < box.top + 50) host.scrollTop -= 16;
        else if (event.clientY > box.bottom - 50) host.scrollTop += 16;
      };
      handle.onpointerup = handle.onpointercancel = event => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        row.classList.remove("dragging");
        over?.classList.remove("drop");
        if (event.type === "pointerup" && over && over !== row)
          this.act("moveColor", row.dataset.slot + "/" + over.dataset.slot);
      };
    });
    root.addEventListener("click", (e) => {
      const target = e.target.closest("button[data-action]");
      target?.closest(".show-options")?.hidePopover();
      if (target?.dataset.action === "info") {
        this.showPreviewInfo(target.getAttribute("aria-expanded") !== "true");
        return;
      }
      if (target) this.act(target.dataset.action, target.dataset.arg, target);
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.camera?.expanded && !this.main.querySelector("#preview-info:not([hidden])")) {
        this.act(this.previewOnly ? "nav" : "shrink", "Shows");
        return;
      }
      if (e.key === "Escape" && this.main.querySelector("#preview-info:not([hidden])")) {
        this.showPreviewInfo(false);
        this.main.querySelector("#preview .info").focus();
        e.stopPropagation();
      }
    });
    this.main.addEventListener("toggle", (e) => {
      const menu = e.target;
      if (menu.matches(".ha-settings") && menu.isConnected) this.integrationOpen = menu.open;
      if (!menu.matches(".show-options") || e.newState !== "open") return;
      const anchor = menu.previousElementSibling.getBoundingClientRect();
      const above = anchor.bottom + menu.offsetHeight + 12 > innerHeight && anchor.top > innerHeight / 2;
      const y = above ? anchor.top - menu.offsetHeight - 4 : anchor.bottom + 4;
      menu.style.top = Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8)) + "px";
      menu.style.left = Math.max(8, anchor.right - menu.offsetWidth) + "px";
      menu.querySelector("button").focus({ preventScroll: true });
    }, true);
    this.main.addEventListener("change", (e) => {
      if (e.target.id === "play-choice") {
        this.manualChoices();
        return;
      }
      if (e.target.id === "show-category") {
        this.categoryFilter = e.target.value;
        this.filterShows();
        return;
      }
      if (e.target.id === "show-preset") {
        this.scheduleFilter = e.target.value;
        this.filterShows();
        return;
      }
      if (!e.target.matches(".scope-menu select")) return;
      const destination = e.target.value;
      const zone = e.target.id === "zone-scope";
      // Keep the current label if a validation error blocks navigation.
      e.target.value = String(zone ? this.zoneIndex : this.selected);
      this.act(zone ? "pickZone" : "scope", destination);
    });
    this.main.addEventListener("input", (e) => {
      const input = e.target;
      if (input.id === "show-search") {
        this.showQuery = input.value;
        this.filterShows();
        return;
      }
      if (input.dataset.field === undefined) return;
      try {
        this.bindings[input.dataset.field](input);
        input.setCustomValidity("");
        if (input.closest(".ha-settings")) this.updateIntegration();
        if (input.validity.valid) this.paint();
      } catch (err) {
        input.setCustomValidity(err.message);
      }
      this.updateSaves();
    });
  }

  connect() {
    this.disconnect();
    const head = this.main.querySelector(".designer-head, .setup-top, .site-layout");
    if (head) this.previewSize.observe(head);
    this.timer = setInterval(() => this.tick(), 1000);
  }

  disconnect() {
    clearInterval(this.timer);
    stopPainting(this.camera);
    this.previewSize.disconnect();
  }

  reset() {
    this.showQuery = this.categoryFilter = this.scheduleFilter = "";
    this.collapsed.clear();
    this.bulbEditor?.dispose();
    this.bulbEditor = null;
    this.go("Home");
    this.previewSize.disconnect();
    this.data = this.layout = null;
    this.bindings = [];
    this.main.replaceChildren();
    this.banner.replaceChildren();
    this.root.querySelector("nav").replaceChildren();
    this.message();
  }

  accept(data) {
    if ((this.dirty || this.bulbEditor || this.item && ["Categories","Buildings","Attributes"].includes(this.page)) && this.data) {
      this.data.session = data.session;
      this.updateBanner();
      return;
    }
    // A clean reconnect must not pair an old layout with a newer save revision.
    const reloadMap = this.page === "Setup" && (this.data?.revision !== data.revision || !data.controllers[this.device]);
    this.data = data;
    if (reloadMap) {
      const zones = this.zonesOpen;
      this.openMap(data.controllers[this.device] ? this.device : Object.keys(data.controllers)[0]);
      this.zonesOpen = zones;
    }
    this.render();
  }

  message(text = "", problem = false) {
    const error = this.main.querySelector(".cinema-error");
    if (error) {
      error.textContent = problem ? text : "";
      error.closest("#preview").classList.remove("quiet");
    }
    this.status.textContent = text;
    this.status.classList.toggle("problem", problem);
    if (text && !error) this.status.scrollIntoView({ block: "nearest" });
  }

  async tick() {
    const session = this.data?.session;
    if (!this.data || this.busy || document.hidden || this.bulbEditor?.busy) return;
    if (session) this.countdown();
    const now = Date.now();
    if (
      session?.kind === "preview" &&
      session.token === this.previewToken &&
      session.mine &&
      !session.restoring &&
      !this.renewing &&
      now < session.due * 1000 &&
      this.edited > (session.due - 900) * 1000 &&
      now - this.edited < 30000 &&
      now > (session.due - 880) * 1000
    ) {
      this.edited = 0;
      await this.renewPreview(session);
      return;
    }
    if (!this.pollAfter) this.pollAfter = now + 10000;
    const overdue = session?.due && session.due <= now / 1000;
    if (now >= this.pollAfter || (overdue && now >= (this.retryAfter || 0))) {
      this.retryAfter = now + 5000;
      this.pollAfter = now + 10000;
      await this.act("sync");
    }
  }

  async renewPreview(session) {
    // A background renewal must leave the active input and Stop usable.
    this.renewing = true;
    try {
      const result = await this.request({ op: "extend", token: session.token });
      if (session !== this.data?.session || this.busy) return;
      this.data.session = result.session;
      if (result.session?.token === session.token && !result.session.restoring) this.countdown();
      else this.updateBanner();
    } catch {
      if (session === this.data?.session && !this.busy) {
        this.pollAfter = Date.now();
        this.message("Couldn’t renew live preview. Check the connection.", true);
      }
    } finally {
      this.renewing = false;
    }
  }

  countdown() {
    const session = this.data.session;
    if (!session?.due || session.restoring) return;
    const left = Math.max(0, Math.ceil(session.due - Date.now() / 1000));
    if (session.kind === "preview") {
      const warning = left > 0 && left <= 120;
      for (const item of this.root.querySelectorAll(".idle-warning, [data-idle]")) {
        item.hidden = !warning;
      }
      return;
    }
    const node = this.root.querySelector('[role="timer"]');
    if (!node) return;
    node.textContent = left
      ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`
      : "Checking playback…";
  }

  updateBanner() {
    this.bulbEditor?.sync();
    const session = this.data.session;
    if (session?.token !== this.previewToken) this.previewToken = null;
    this.banner.replaceChildren();
    if (this.page === "Home" && !this.helpOpen) {
      this.updateHome(session);
      return;
    }
    if (this.page === "Editor" && !this.helpOpen) {
      this.renderDock(session);
      return;
    }
    if (!session || ["show", "schedule"].includes(session.kind)) return;
    if (this.currentTab === "Schedules" && !this.helpOpen) {
      this.banner.innerHTML = button(session.restoring ? "Restoration pending · Home" :
        session.kind === "identify" ? "Identifying · Home" : "Live preview · Home", "nav", "Home");
      return;
    }
    const label = session.kind === "identify" ? "Identifying" : "Live preview";
    const preview = session.kind === "preview";
    const extend = preview ? idleWarning() : session.kind === "identify" ? button("Extend", "extend") : "";
    this.banner.innerHTML = session.restoring
      ? `Restoration pending. ${button("Retry", "stop")}`
      : `<strong>${escape(label)}</strong> ${session.due && !preview ? '<span role="timer"></span>' : ""}
      ${session.mine ? extend : ""}${button("Stop", "stop")}`;
    this.countdown();
  }

  saveButton(label, section, action = "save") {
    const symbol = section === "shows" ? "share" : "save";
    return `<button class="primary commit" type="button" data-action="${action}" data-arg="${section}"
      aria-label="${label}" title="${label}">${icon(symbol)}<span>${label}</span></button>`;
  }

  currentDocument() {
    if (this.page === "Setup") return this.layout;
    if (this.page === "Editor") return showDocument(this.item);
    return this.profileSchedule ?? this.item;
  }

  updateSaves() {
    const buttons = this.main.querySelectorAll(".commit");
    if (!buttons.length) return;
    const state = fingerprint(this.currentDocument());
    if (this.original === undefined) this.original = state;
    const invalid = !!this.main.querySelector(":invalid");
    this.dirty = state !== this.original && state !== this.draftVersion || invalid;
    for (const control of buttons) {
      const section = control.dataset.arg;
      let pending = state !== this.original;
      if (section === "drafts") pending = state !== (this.draftVersion ?? this.original);
      if (section === "shows" && this.saved.drafts && !this.saved.shows) pending = true;
      control.disabled = !pending || invalid;
      control.classList.toggle("pending", pending || invalid);
      const label = control.getAttribute("aria-label");
      control.title = label + (invalid ? " · Check invalid fields" : pending ? " · Changes pending" : "");
    }
  }

  markEdited(membership = false) {
    if (!membership && this.undoMembership) {
      this.undoMembership = null;
      this.main.querySelector("[data-action=undoMembership]")?.remove();
    }
    this.dirty = true;
    if (this.page === "Editor") this.edited = Date.now();
    this.updateSaves();
  }

  field(title, value, accept, type = "text", options = {}) {
    const index =
      this.bindings.push((input) => {
        const v =
          type === "checkbox"
            ? input.checked
            : ["number", "range"].includes(type)
              ? options.optional && input.value === "" ? "" : input.valueAsNumber
              : input.value;
        if (typeof v === "number" && !(options.decimal ? Number.isFinite(v) : Number.isInteger(v)))
          throw Error("Check this number.");
        // Navigation and assignment actions may be blocked by another invalid field
        // or an address conflict. Only their successful render changes the selection.
        if (options.actionPicker) input.value = String(value);
        accept(v, input);
        if (!options.view) this.markEdited();
      }) - 1;
    const attr = `data-field="${index}"`;
    const caption = options.compact ? `<span class="visually-hidden">${escape(title)}</span>` : escape(title);
    if (type === "select")
      return `<label>${caption}<select ${attr}>${options.items
        .map(
          ([key, name]) =>
            `<option value="${escape(key)}" ${String(value) === String(key) ? "selected" : ""}>${escape(name)}</option>`,
        )
        .join("")}</select></label>`;
    if (type === "checkbox")
      return `<label class="check"><input ${attr} type="checkbox" ${value ? "checked" : ""}>${escape(title)}</label>`;
    const limits = ["number", "range"].includes(type)
      ? `min="${options.min ?? 0}" max="${options.max ?? 255}" step="${options.decimal ? "any" : 1}" ${options.optional ? "" : "required"}`
      : "";
    const placeholder = options.placeholder ? `placeholder="${escape(options.placeholder)}"` : "";
    return `<label>${caption}<input ${attr} type="${type}" value="${escape(value)}" ${limits} ${placeholder} maxlength="${options.length ?? 80}"></label>`;
  }

  brightness(label, level, accept) {
    return `<div class="percentage">${this.field(label, asPercent(level),
      (v) => accept(asLevel(v)), "number", { max: 100, decimal: true })}</div>`;
  }

  bind(object, key, label, type = "text", options = {}) {
    return this.field(
      label,
      object[key],
      (value) => {
        object[key] = key === "direction" ? Number(value) : value;
      },
      type,
      options,
    );
  }

  get currentTab() {
    if (["Attributes", "Buildings", "Categories", "Controllers"].includes(this.page)) return "Setup";
    if (this.profileSchedule) return "Schedules";
    return this.page === "Editor" ? "Shows" : this.page === "Rotation" ? "Schedules" : this.page;
  }

  renderTabs() {
    const where = this.helpOpen ? "Help" : this.currentTab;
    this.root.querySelector("nav").innerHTML = tabs.map(tab => {
      return `<button data-action="nav" data-arg="${tab}" aria-label="${tab}" title="${tab}" ${where === tab ? 'aria-current="page"' : ""}>
        ${icon(tabIcons[tab]) + (tab === "Help" ? "" : `<span class="nav-title">${tab}</span>`)}</button>`;
    }).join("");
  }

  toggleHelp() {
    // Keep the actual form, including partially typed fields and unsaved work.
    const host = this.root.host;
    if (!this.helpOpen) this.returnScroll = host.scrollTop;
    this.helpOpen = !this.helpOpen;
    this.help.innerHTML = this.helpOpen ? helpPage : "";
    this.renderTabs();
    this.updateBanner();
    if (!this.helpOpen) this.paint();
    host.scrollTop = this.helpOpen ? 0 : this.returnScroll;
  }

  render() {
    this.previewSize.disconnect();
    if (this.renderedGroup && this.main.querySelector(".fold")) {
      const open = [...this.main.querySelectorAll(".fold[open]")].map((el) => el.dataset.fold);
      this.groupFolds.set(this.renderedGroup, new Set(open));
      this.selectionOpen = this.renderedGroup === this.item?.groups?.[this.selected] &&
        this.main.querySelector(".selection-tools")?.open;
    }
    this.bindings = [];
    this.renderTabs();
    this.root.querySelector(".library").hidden =
      this.page !== "Shows" || Object.keys(this.data.shows).length > 0 || Object.keys(this.data.drafts).length > 0;
    this.root.querySelector("footer").hidden = this.page !== "Controllers";
    this.main.innerHTML =
      this.page === "Editor"
        ? this.editor()
        : this.page === "Setup"
          ? this.setupTabs() + this.mapper()
          : ["Attributes", "Buildings", "Categories"].includes(this.page) ? this.setupTabs() + this.setupList()
          : this.page === "Controllers" ? this.setupTabs()
          : this.page === "Rotation"
            ? this.rotation()
            : this.library();
    this.updateIntegration();
    this.updateSaves();
    if (this.page === "Shows") this.filterShows();
    if (this.page === "Home") this.homeDate = this.localDate();
    this.updateBanner();
    this.paint(false);
    const head = this.main.querySelector(".designer-head, .setup-top, .site-layout");
    if (head) this.previewSize.observe(head);
  }

  home() {
    const { shows, schedules, selection = {}, controllers, maps } = this.data;
    const current = selection.current ?? selection.default;
    const selected = schedules[current];
    const ordered = (items) => Object.entries(items).sort(([, a], [, b]) => byName.compare(a.name, b.name));
    const options = (section, label) => {
      const items = ordered(this.data[section]);
      if (!items.length) return "";
      return `<optgroup label="${label}">${items.map(([key, item]) =>
        `<option value="${section}/${escape(key)}">${escape(item.name)}</option>`).join("")}</optgroup>`;
    };
    const showCount = Object.keys(shows).length, scheduleCount = Object.keys(schedules).length;
    const next = nextSeason(schedules, this.localDate());
    const stat = (tab, total) => `<button data-action="nav" data-arg="${tab}">
      ${icon(tabIcons[tab])}<span>${tab}</span><strong>${total}</strong></button>`;
    const devices = Object.entries(controllers);
    let total = 0, mapped = 0, zones = 0, changed = 0;
    for (const [key, device] of devices) {
      const map = maps[key];
      const counts = device.counts ?? [];
      total += sum(counts);
      if (map && same(map.counts, counts)) {
        mapped += coverage(map).used;
        zones += map.show_zones?.length ?? 0;
      } else if (map) changed++;
    }
    const progress = !devices.length ? "Add a controller" : changed ? "Check controller outputs" :
      total ? `${mapped} of ${total} bulbs mapped` : "Check controller settings";
    return `<div class="home">
      <div class="paper player">
        <div class="now"><div data-now role="status"></div>
          <button class="power" data-action="power">${icon("power")}</button>
        </div>
        <div class="manual">
          <select id="play-choice" aria-label="Choose a show or schedule">
            ${selected ? `<option value="current/${escape(current)}">Current · ${escape(selected.name)}</option>` : ""}
            <option value="">Choose a show or schedule</option>
            ${options("shows", "Shows")}${options("schedules", "Schedules")}
          </select>
          <div data-stage-picker></div>
          <button class="primary" data-action="play">${icon("play")}Play</button>
        </div>
      </div>
      <div class="paper calendar">
        <div>${icon("calendar")}<div><small>Current schedule</small>
          <strong>${escape(selected?.name ?? (selection.candidates?.length > 1 ? "Multiple matches" : "None"))}</strong>
          ${selection.candidates?.length > 1 && selected ? hint("Overlapping schedules · Using default") : ""}</div></div>
        ${next ? `<div>${icon("next")}<div><small>Upcoming · ${escape(next.date)}</small>
          <strong>${escape(next.name)}</strong></div></div>` : ""}
      </div>
      <div class="stats">
        ${stat("Shows", showCount)}${stat("Schedules", scheduleCount)}
      </div>
      <div class="paper progress">
        <button data-action="controllerStatus">${icon("controllers")}<span>Controllers</span><strong data-health></strong>${icon("next")}</button>
        <button data-action="nav" data-arg="Setup">${icon("sections")}<span>${progress}</span>${icon("next")}</button>
        ${total ? `<progress max="${total}" value="${mapped}" aria-label="Bulbs mapped"></progress>` : ""}
        ${devices.length ? `<button data-action="mapZones">${icon("zones")}<span>Show Zones</span><strong>${zones}</strong>${icon("next")}</button>` : ""}
      </div>
    </div>`;
  }

  localDate() {
    const zone = this.root.host._hass?.config?.time_zone;
    return new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(new Date());
  }

  updateHealth() {
    const status = this.main.querySelector("[data-health]");
    if (!status) return;
    const entries = Object.values(this.data.controllers);
    const online = entries.filter(c => this.root.host.online(c)).length;
    status.textContent = entries.length ? `${online}/${entries.length} online` : "None";
    status.classList.toggle("warning", online < entries.length);
  }

  manualChoices() {
    const picker = this.main.querySelector("[data-stage-picker]");
    const [kind, key] = this.main.querySelector("#play-choice").value.split("/");
    const settings = kind === "schedules" && this.data.schedules[key]?.lighting;
    picker.innerHTML = settings ? `<select aria-label="Profile">
      <option value="">As configured</option>
      ${settings.profiles.map((p, i) => `<option value="${i}">${escape(p.name)}</option>`).join("")}
      </select><select aria-label="Stage" hidden></select>` : "";
    if (settings) {
      const [profile, stage] = picker.querySelectorAll("select");
      profile.onchange = () => {
        stage.hidden = profile.value === "";
        stage.innerHTML = stage.hidden ? "" : settings.stages.filter(({id}) =>
          !settings.profiles[Number(profile.value)].stages[id].hold)
          .map(s => `<option value="${escape(s.id)}">${escape(s.name)}</option>`).join("");
      };
    }
    this.updateBanner();
  }

  updateHome(session) {
    const blocked = session && (session.restoring || !["show", "schedule"].includes(session.kind));
    const power = this.main.querySelector(".power");
    if (!power) return;
    const selection = this.data.selection;
    power.disabled = !!blocked || !(session || selection?.current || selection?.default);
    power.setAttribute("aria-pressed", String(!!session && !blocked));
    power.title = session ? "Turn off lighting" : "Turn on lighting";
    power.setAttribute("aria-label", power.title);
    this.main.querySelector('[data-action="play"]').disabled =
      !!blocked || !this.main.querySelector("#play-choice").value;
    const schedule = this.data.schedules[session?.schedule_id];
    const profile = session?.everyday;
    const stage = schedule?.lighting?.stages.find(s => s.id === profile?.stage);
    const title = !session ? "Off" : session.restoring ? (session.power_off ? "Shutdown pending" : "Restoration pending") :
      session.kind === "preview" ? "Live preview" : session.kind === "identify" ? "Identifying bulbs" :
      session.override || session.show_name || session.name;
    const detail = !session || blocked ? "" : [session.override ? "Temporary" : session.manual ? "Manual" : "",
      schedule?.name ?? (session.kind === "schedule" ? session.name : ""), profile?.name, stage?.name].filter(Boolean).join(" · ");
    const timer = session?.due && session.kind !== "preview" && !session.restoring;
    const extra = !session?.mine || session.restoring ? "" : session.kind === "preview" ? idleWarning() :
      session.kind === "identify" ? button("Extend", "extend") : "";
    const recovery = session?.restoring ? button("Retry", "stop") :
      session?.kind === "preview" ? button("End live preview", "stop") :
      session?.kind === "identify" ? button("End identification", "stop") : "";
    this.main.querySelector("[data-now]").innerHTML = `<small>${session ? "Now playing" : "Studio"}</small>
      <h2>${escape(title)}</h2>${detail ? `<span>${escape(detail)}</span>` : ""}
      ${timer ? '<span role="timer"></span>' : ""}${extra}${recovery}`;
    this.updateHealth();
    this.countdown();
  }

  scheduleSummary(key, item) {
    const { current, candidates = [], eligible = [] } = this.data.selection ?? {};
    const state = key === current ? "Current" : candidates.includes(key) ? "Matches today"
      : eligible.includes(key) ? "Available" : item.enabled === false ? "Manual only" : "Outside dates";
    const dates = item.start ? `${item.start} – ${item.end}${item.annual ? " · Annual" : ""}` : "Any date";
    return hint(`${state} · ${dates}`) +
      (item.lighting ? hint(`${item.lighting.profiles.length} profiles · ${item.lighting.stages.length} stages`) :
      hint(`${item.shows.length} ${item.shows.length === 1 ? "show" : "shows"} · ${item.order === "random" ? "Random" : "In order"} · ${item.minutes} min each`));
  }

  library() {
    if (this.page === "Home") return this.home();
    if (this.page === "Profiles") return this.profiles();
    if (this.page === "Schedules") {
      const cards = Object.entries(this.data.schedules)
        .sort(([, a], [, b]) => Number(!!b.default) - Number(!!a.default) || byName.compare(a.name, b.name))
        .map(([key, item]) => {
          const menu = `schedule-options-${escape(key)}`;
          return `<div class="tile">
            <div class="inline"><h3>${escape(item.name)}</h3>
              ${item.default ? '<strong class="badge">Default</strong>' : ""}</div>
            ${this.scheduleSummary(key, item)}
            <div class="actions">${button("Open", "schedules", key)}
              <button class="show-more" popovertarget="${menu}" aria-label="More actions for ${escape(item.name)}">
                ${icon("more")}</button>
              <div class="show-options" id="${menu}" popover="auto" role="group" aria-label="Actions for ${escape(item.name)}">
                ${button("Copy automation ID", "copyId", key)}
                ${button("Delete", "delete", "schedules/" + key, "remove")}
              </div>
            </div></div>`;
        });
      return `<div class="inline"><h1>Schedules</h1>${button("New schedule", "schedules", "", "primary")}</div>
        <div class="tiles">${cards.join("")}</div>`;
    }
    const schedules = Object.entries(this.data.schedules).filter(([, s]) => s.shows.length)
      .sort(([, a], [, b]) => byName.compare(a.name, b.name));
    if (!schedules.length || (this.scheduleFilter !== "none" && !schedules.some(([id]) => id === this.scheduleFilter)))
      this.scheduleFilter = "";
    const categories = this.data.categories ?? [];
    if (!categories.length || (this.categoryFilter !== "none" && !categories.some(c => c.id === this.categoryFilter)))
      this.categoryFilter = "";
    const list = (section, label) => {
      const rows = Object.entries(this.data[section]).map(([key, show]) => showRow(section, key, show, schedules))
        .sort((a, b) => byName.compare(a.title, b.title));
      if (!rows.length) return "";
      const groups = categories.length ? [...categories, {id:"", name:"Uncategorised"}] : [{id:"", name:label}];
      return `<div data-library="${section}">${section === "drafts" ? '<div class="heading"><h2>Private drafts</h2></div>' : ""}
        ${groups.map(({id, name}) => {
          const members = rows.filter(row => !categories.length || row.category === id);
          if (!members.length) return "";
          return `<div data-category="${escape(id || "none")}">
            ${categories.length ? button(name + " · " + members.length, "collapse", section + "/" + id, "category-heading") : ""}
            <ul class="show-list" aria-label="${escape(name)}">${members.map(row => row.html).join("")}</ul></div>`;
        }).join("")}</div>`;
    };
    const any = Object.keys(this.data.shows).length || Object.keys(this.data.drafts).length;
    const choices = [["", "All shows"], ...schedules.map(([id, s]) => [id, s.name]), ["none", "Unscheduled"]];
    return `<div class="show-browser"><div class="inline"><div class="show-title">
      <h1>Shows</h1><output aria-live="polite"></output></div><div class="show-title">
      ${button("New show", "shows", "", "primary")}</div></div>
      ${any ? `<div class="show-filters">
        <label>${icon("search")}<input type="search" id="show-search" placeholder="Search shows"
          aria-label="Find a show by name, effect or schedule" value="${escape(this.showQuery)}"></label>
        ${categories.length ? `<select id="show-category" aria-label="Filter by category">
          ${[["","All categories"], ...categories.map(c => [c.id,c.name]), ["none","Uncategorised"]].map(([id,name]) =>
            `<option value="${escape(id)}" ${this.categoryFilter === id ? "selected" : ""}>${escape(name)}</option>`).join("")}</select>` : ""}
        ${schedules.length ? `<select id="show-preset" aria-label="Filter by schedule">
          ${choices.map(([id, name]) => `<option value="${escape(id)}"${id === this.scheduleFilter ? " selected" : ""}>${escape(name)}</option>`).join("")}
        </select>` : ""}</div>
        ${list("shows", "Shows")}${list("drafts", "Private drafts")}
        <div class="no-matches" hidden>No matching shows${button("Clear filters", "clearFilters")}</div>` : ""}
      </div>`;
  }

  filterShows() {
    const reset = this.main.querySelector(".no-matches");
    if (!reset) return;
    const query = searchText(this.showQuery);
    const filter = this.scheduleFilter;
    let count = 0;
    for (const section of this.main.querySelectorAll("[data-library]")) {
      let visible = 0;
      for (const row of section.querySelectorAll(".show-row")) {
        const links = row.dataset.presets;
        const matches = !filter || (section.dataset.library === "shows" &&
          (filter === "none" ? !links : links.split(" ").includes(filter)));
        const category = row.closest("[data-category]").dataset.category;
        row.hidden = !matches || !!this.categoryFilter && this.categoryFilter !== category || !row.dataset.query.includes(query);
        if (!row.hidden) visible++;
      }
      for (const group of section.querySelectorAll("[data-category]")) {
        group.hidden = !group.querySelector(".show-row:not([hidden])");
        const header = group.querySelector(".category-heading");
        if (!header) continue;
        const closed = !query && !filter && !this.categoryFilter && this.collapsed.has(header.dataset.arg);
        header.setAttribute("aria-label", header.textContent);
        header.setAttribute("aria-expanded", String(!closed));
        group.querySelector("ul").hidden = closed;
        header.disabled = !!(query || filter || this.categoryFilter);
      }
      section.hidden = !visible;
      count += visible;
    }
    reset.hidden = count > 0;
    this.main.querySelector(".show-title output").textContent = String(count);
  }

  stageEditor(stages) {
    const rows = stages.map((stage, i) => {
      const control = (label, action, glyph, disabled) =>
        `<button class="${action === "removeStage" ? "remove" : ""}" data-action="${action}" data-arg="${i}"
          title="${label}" aria-label="${label}"${disabled ? " disabled" : ""}>${icon(glyph)}</button>`;
      return `<div class="stage-item">
        ${this.field(`Stage ${i + 1} name`, stage.name, v => { stage.name = v; }, "text", {compact:true})}
        ${control("Move up", "stageUp", "chevron", i === 0)}
        ${control("Move down", "stageDown", "chevron", i === stages.length - 1)}
        ${control("Remove stage", "removeStage", "remove", stages.length === 1)}
        <small>${i === 0 ? "Start · " : ""}HA ID · <code>${escape(stage.id)}</code></small>
      </div>`;
    });
    return `<div class="inline"><h1>Stages</h1>${button("Done", "closeStages")}</div>
      <div class="paper">${rows.join("")}${button("Add stage", "addStage")}</div>`;
  }

  checkProfiles() {
    if (this.item.stages.some(s => !s.name.trim())) {
      this.editingStages = true;
      this.render();
      throw Error("Name each stage.");
    }
    const first = this.item.stages[0].id;
    const missing = this.item.profiles.findIndex(p => p.stages[first].hold);
    if (missing >= 0) {
      this.editingStages = false;
      this.selected = missing;
      this.render();
      this.main.querySelector(".stage-choice select").focus();
      throw Error("Choose a starting show for this profile.");
    }
  }

  profiles() {
    const settings = this.item;
    const profiles = settings.profiles;
    const save = `<div class="editor-actions">${button("Back to schedule", "backToSchedule")}
      ${this.saveButton("Save schedule","schedules")}</div>`;
    if (this.editingStages) return save + this.stageEditor(settings.stages);
    const choices = profiles.map((p, i) => [String(i), p.name]);
    const shows = Object.entries(this.data.shows).map(([id, show]) => [id, show.name])
      .sort((a, b) => byName.compare(a[1], b[1]));
    const canSetSpeed = show => show?.allow_speed && show.groups.some(hasMotion);
    const profile = profiles[this.selected];
    const start = settings.mode === "fixed" ? String(settings.selected) : settings.mode;
    const on = this.field("On activation", start, (v) => {
      if (["random", "ordered"].includes(v)) settings.mode = v;
      else { settings.mode = "fixed"; settings.selected = Number(v); }
    }, "select", {items: [["random", "Random profile"], ["ordered", "Next in order"], ...choices]});
    const picker = this.field("Edit profile", this.selected, (v) => {
      this.selected = Number(v);
      this.render();
    }, "select", {items: choices, view: true});
    const rows = profile && settings.stages.map(({id:stage, name:label}, index) => {
      const step = profile.stages[stage];
      const show = this.data.shows[step.show];
      const choose = (v) => {
        if (v === "hold") {
          profile.stages[stage] = {hold:true};
        } else {
          const paired = index === 0 && Object.values(profile.stages).every(s => s.show === step.show);
          for (const s of paired ? Object.values(profile.stages) : [step]) {
            delete s.hold;
            s.show = v;
            if (!this.data.shows[v].allow_brightness) delete s.brightness_pct;
            if (!canSetSpeed(this.data.shows[v])) delete s.speed;
          }
        }
        this.markEdited();
        this.render();
      };
      const field = this.bindings.push(input => choose(input.value)) - 1;
      const prefix = profile.name + " · ";
      const title = step.hold ? "No change" : show?.name.startsWith(prefix) ? show.name.slice(prefix.length) : show?.name;
      const choice = `<label>${escape(label)}<span class="stage-choice">
        <select data-field="${field}" aria-label="${escape(label)}">
        ${index || step.hold ? `<option value="hold"${step.hold ? " selected" : ""}${index ? "" : " disabled"}>No change</option>` : ""}
        ${shows.map(([id, name]) => `<option value="${escape(id)}"${id === step.show ? " selected" : ""}>${escape(name)}</option>`).join("")}
        </select><span class="run-label" aria-hidden="true">${escape(title || show?.name || "Select show")}</span>${icon("chevron")}
        </span></label>`;
      if (step.hold) return `<div class="everyday-row">${choice}</div>`;
      const pct = asPercent(show?.brightness ?? 0);
      const level = show?.allow_brightness
        ? this.field(label + " brightness", step.brightness_pct ?? "", (v) => {
          if (v === "") delete step.brightness_pct;
          else step.brightness_pct = v;
        }, "number", {min: 1, max: 100, optional: true, placeholder: String(pct), compact: true})
        : `<label><input disabled aria-label="${escape(label)} brightness" value="${pct}"></label>`;
      const speed = canSetSpeed(show)
        ? `<div class="stage-speed">Speed ${this.field(label + " speed", step.speed ?? "", v => {
          if (v === "") delete step.speed;
          else step.speed = v;
        }, "number", {optional:true, compact:true})}</div>` : "";
      return `<div class="everyday-row">${choice}<div class="percentage">${level}</div>
        ${this.editMember(step.show)}${speed}</div>`;
    });
    return save + `<div class="everyday-head"><h1>Profiles</h1>${button("Edit stages", "editStages")}
      ${shows.length ? button("Add profile", "addProfile", "", "primary") : button("New show", "shows", "", "primary")}</div>
      ${profile ? `<div class="paper"><div class="profile-choice">${on}<div class="everyday-tools">${picker}
        ${button("Remove", "removeProfile", "", "remove")}</div></div>
        ${this.field("Profile name", profile.name, (v) => {
          profile.name = v;
          for (const select of this.main.querySelectorAll(".profile-choice select"))
            for (const option of select.options)
              if (option.value === String(this.selected)) option.textContent = v;
        })}
        ${rows.join("")}</div>` : hint(shows.length ? "Add a profile to choose lighting for each stage." : "Share a show to get started.")}`;
  }

  propertyInput(field, values, key, setup = false) {
    const name = setup ? "Default value" : field.name;
    const own = Object.hasOwn(values, key);
    let caption, control;
    if (field.type === "boolean") {
      caption = `<strong>${escape(name)}</strong>`;
      control = this.field(name, own ? String(values[key]) : "", v => {
        if (v === "") delete values[key];
        else values[key] = v === "true";
      }, "select", {compact:!setup, items:[["", setup ? "Unset" : "Inherit"], ["true","Yes"], ["false","No"]]});
      if (setup) return control;
    } else {
      caption = this.field(name, own, checked => {
        if (checked) values[key] = field.type === "number" ? 0 : "";
        else delete values[key];
        this.render();
      }, "checkbox");
      control = own ? this.field(name+" value", values[key], v => values[key] = v, field.type,
        {compact:!setup, decimal:true, min:-Number.MAX_SAFE_INTEGER, max:Number.MAX_SAFE_INTEGER, length:160}) : "";
      if (setup) return caption + control;
    }
    return `<div class="ha-attribute"><div>${caption}<small></small></div>${control}</div>`;
  }

  editMember(key) {
    const schedule = this.data.schedules[this.saved.schedules];
    if (!schedule || !this.data.shows[key] || !usesShow(schedule, key)) return "";
    const label = escape("Edit show · " + this.data.shows[key].name);
    return `<button type="button" class="edit-member" data-action="editMember" data-arg="${escape(key)}"
      title="${label}" aria-label="${label}">${icon("pencil")}</button>`;
  }

  updateIntegration() {
    const panel = this.main.querySelector(".ha-settings");
    if (!panel) return;
    const show = this.page === "Editor" ? this.item : null;
    const schedule = show ? this.data.schedules[this.previewSchedule] : this.item;
    const summary = show ? [show.allow_direct !== false ? "Direct activation" : "Schedules only",
      show.allow_brightness && "Brightness", show.allow_speed && show.groups.some(hasMotion) && "Speed"]
      : [schedule.enabled ? "Automatic & manual" : "Manual only"];
    const count = Object.keys(this.item.properties ?? {}).length;
    if (count) summary.push(`${count} attribute${count === 1 ? "" : "s"}`);
    panel.querySelector("summary small").textContent = summary.filter(Boolean).join(" · ");
    panel.querySelectorAll(".ha-attribute small").forEach((node, i) => {
      node.textContent = attributeValue(this.data.fields[i], show, schedule);
    });
  }

  integration(item) {
    const show = this.page === "Editor";
    const permissions = show
      ? this.field("Direct activation", item.allow_direct !== false, v => item.allow_direct = v, "checkbox") +
        this.bind(item, "allow_brightness", "Brightness override", "checkbox") +
        (item.groups.some(hasMotion) ? this.bind(item, "allow_speed", "Speed override", "checkbox") : "")
      : this.bind(item, "enabled", "Automatic selection and activation", "checkbox");
    const fields = this.data.fields ?? [];
    const choices = show ? Object.entries(this.data.schedules)
      .filter(([, schedule]) => usesShow(schedule, this.saved.shows))
      .map(([id, schedule]) => [id, schedule.name])
      .sort((a, b) => byName.compare(a[1], b[1])) : [];
    if (!choices.some(([id]) => id === this.previewSchedule)) this.previewSchedule = "";
    const context = show && choices.length ? this.field("Preview as", this.previewSchedule,
      v => this.previewSchedule = v, "select", {view:true, items:[["", "Standalone"], ...choices]}) : "";
    const attributes = fields.map(field => this.propertyInput(field, item.properties ??= {}, field.key)).join("");
    return `<details class="ha-settings" ${this.integrationOpen ? "open" : ""}>
      <summary>${icon("everyday")}<span><strong>Home Assistant Integration</strong><small></small></span>${icon("chevron")}</summary>
      <div class="permissions">${permissions}</div>
      ${fields.length ? `<h3>Custom Attributes</h3>${context}${attributes}` : ""}</details>`;
  }

  setupList() {
    const attrs = this.page === "Attributes", buildings = this.page === "Buildings";
    const noun = attrs ? "attribute" : buildings ? "building" : "category";
    const title = attrs ? "Custom Attributes" : buildings ? "Buildings" : "Show Categories";
    const rows = this.setupItems();
    const site = buildings && Object.values(this.data.maps).some(map => map.runs.length)
      ? '<div class="site-north"><canvas class="site-layout" role="img" aria-label="Building placement"></canvas><b>↑ N</b></div>' : "";
    const types = { boolean: "Yes / No", number: "Number", text: "Text" };
    if (this.item) {
      const f = this.item;
      const content = this.removing
        ? `<h2>Remove ${escape(f.name)}?</h2>` + (this.page === "Categories"
          ? this.field("Move shows and drafts to", this.replacement, v => this.replacement = v, "select",
            { items: [["", "Uncategorised"], ...rows.filter(r => r.id !== f.id).map(r => [r.id, r.name])] }) : "")
        : this.bind(f, "name", attrs ? "Attribute name" : buildings ? "Building name" : "Category name") +
          (attrs ? (this.row < rows.length ? `<p>HA key · <code>${escape(f.key)}</code></p>` : this.bind(f, "key", "HA key")) +
          this.field("Type", f.type, t => {
            f.type = t;
            delete f.default;
            this.render();
          }, "select", {items: Object.entries(types)}) + this.propertyInput(f, f, "default", true)
          : buildings ? this.buildingFields(f, rows) : "");
      return `<div class="editor-actions"><h1>${title}</h1>
        ${button("Cancel", "cancelRow")}${this.removing ? "" : this.saveButton("Save", "row", "saveRow")}</div>
        ${site}<div class="paper">${content}
        ${this.removing ? button("Remove", "saveRow", "", "remove") : ""}</div>`;
    }
    return `<div class="inline"><h1>${title}</h1>${button("Add " + noun, "editRow", rows.length, "primary")}</div>
      ${site}<div class="setup-list">${rows.map((r, i) => {
        const detail = attrs ? [r.key, types[r.type], r.default === true ? "Yes" : r.default === false ? "No" : r.default ?? "Unset"].join(" · ")
          : buildings ? r.controllers.map(key => this.data.controllers[key]?.name ?? "Unavailable").join(", ")
          : Object.values(this.data.shows).filter(s => s.category === r.id).length + " shared";
        const control = (label, action, symbol) => `<button data-action="${action}" data-arg="${i}"
          aria-label="${label} ${escape(r.name)}" title="${label}">${icon(symbol)}</button>`;
        return `<div><span><strong>${escape(r.name)}</strong><small>${escape(detail)}</small></span>
          ${this.page === "Categories" && i ? control("Move up", "promote", "up") : ""}
          ${control("Edit", "editRow", "pencil")}${control("Remove", "removeRow", "remove")}</div>`;
      }).join("")}</div>`;
  }

  setupItems() {
    return this.data[this.page === "Attributes" ? "fields" : this.page.toLowerCase()] ?? [];
  }

  buildingFields(f, rows) {
    const busy = new Set(rows.filter(r => r.id !== f.id).flatMap(r => r.controllers));
    const choices = Object.entries(this.data.controllers).filter(([key]) => !busy.has(key));
    const select = (label, key, items) => this.field(label, f[key] ?? "", value => {
      if (key === "unit" && f.unit !== value) {
        const factor = value === "ft" ? 1 / .3048 : .3048;
        for (const prop of ["gap", "offset", "ground"]) f[prop] = +(f[prop] * factor).toFixed(4);
        f.spacing = +(f.spacing * (value === "ft" ? 1 / 2.54 : 2.54)).toFixed(4);
      }
      if (value) f[key] = value;
      else delete f[key];
      this.render();
    }, "select", {items});
    const distance = (label, key, min = -9999, max = 9999) =>
      this.bind(f, key, label, "number", { min, max, decimal: true });
    const along = ["Front", "Rear"].includes(f.side);
    return `<h3>Controllers</h3><div class="zone-runs">${choices.map(([key, device]) =>
      this.field(device.name, f.controllers.includes(key), checked => {
        f.controllers = f.controllers.filter(k => k !== key);
        if (checked) f.controllers.push(key);
      }, "checkbox")).join("") || hint("All controllers are assigned.")}</div>
      <div class="form">${select("Units", "unit", [["ft", "Feet"], ["m", "Metres"]])}
      ${distance("Unmeasured bulb spacing (" + (f.unit === "ft" ? "in" : "cm") + ")", "spacing", .01, 1000)}
      ${this.row ? select("Relative to", "relative", [["", "Map origin"], ...rows.slice(0, this.row).map(r => [r.id, r.name])]) : ""}
      ${f.relative ? select("Side", "side", sides.map(s => [s, s])) +
        select("Align", "align", [["start", along ? "Left edges" : "Front edges"], ["centre", "Centres"], ["end", along ? "Right edges" : "Rear edges"]]) +
        distance("Gap (" + f.unit + ")", "gap", 0) + distance("Offset (" + f.unit + ")", "offset") : ""}
      ${distance("Ground height (" + f.unit + ")", "ground")}
      ${this.field("Front faces", this.customAngle ? "Custom" : facing(f.rotation), value => {
        this.customAngle = value === "Custom";
        if (!this.customAngle) f.rotation = turn(value);
        this.render();
      }, "select", {items: [...compass, "Custom"].map(v => [v,v])})}
      </div>${this.customAngle || facing(f.rotation) === "Custom" ? `<details class="guide" open>
        <summary>Advanced</summary>${distance("Rotation (°)", "rotation", -360, 360)}</details>` : ""}`;
  }

  async saveRows(items) {
    const value = this.page === "Attributes" ? { fields: items } : { items };
    if (this.removing && this.replacement) value.replace = this.replacement;
    await this.command({op: "save", section: this.page.toLowerCase(), value, revision: this.data.revision});
    this.dirty = false;
    this.item = null;
    this.message("Saved.");
  }

  rotation() {
    const item = this.item;
    item.order ??= "ordered";
    const random = item.order === "random";
    item.enabled ??= true;
    item.annual ??= false;
    item.start ??= "";
    item.end ??= "";
    return `<div class="editor-actions"><h1>Schedule</h1>${button("Cancel","nav","Schedules")}
      ${this.saveButton("Save schedule","schedules")}</div><div class="paper">
      ${this.bind(item, "name", "Schedule name")}
      ${this.bind(item, "default", "Default schedule", "checkbox")}
      ${this.field("Playback",item.lighting ? "stages" : "rotation",v=>{
        if (v==="stages") {
          item.lighting=this.pendingProfiles ?? {mode:"fixed",selected:0,profiles:[],stages:[{id:"default",name:"Default"}]};
        } else {
          this.pendingProfiles=item.lighting;
          delete item.lighting;
        }
        this.markEdited();
        this.render();
      },"select",{items:[["rotation","Timed rotation"],["stages","Profiles and stages"]]})}
      ${item.lighting ? actions(button("Edit profiles and stages","editProfiles")) : `
      <div class="form">
      ${this.field("Playback order", item.order, (v) => this.act("order", v), "select", {
        items: [["random", "Random"], ["ordered", "In order"]],
      })}
      ${this.bind(item, "minutes", "Minutes per show", "number", { min: 1, max: 1440 })}</div>
      ${hint("One duration applies to all shows. Dates never turn the lights on or off.")}`}
      <div class="form">${this.bind(item, "start", "Start date", "date")}${this.bind(item, "end", "End date", "date")}</div>
      ${this.bind(item, "annual", "Repeat date range annually", "checkbox")}
      ${this.integration(item)}
      ${item.lighting ? "" : `<h2>Shows in this preset</h2>
      ${hint(random ? "Play every show once before shuffling again." : "Play from top to bottom and repeat until stopped.")}
      ${item.shows
        .map(
          (
            key,
            i,
          ) => `<div class="member"><b>${random ? "" : `${i + 1}. `}${escape(this.data.shows[key]?.name ?? "Missing show")}</b>
        ${actions(
          this.editMember(key),
          !random && i ? button("Move up", "up", i) : "",
          !random && i < item.shows.length - 1 ? button("Move down", "down", i) : "",
          button("Remove", "removeMember", i, "remove"),
        )}</div>`,
        )
        .join("")}
      <h2>Add a show</h2>${hint("Choose shows that use the same controllers.")}
      ${this.data.categories?.length ? this.field("Filter by category", this.memberCategory ?? "", value => {
        this.memberCategory = value;
        this.render();
      }, "select", {view: true, items: [["","All categories"], ...this.data.categories.map(c => [c.id,c.name]), ["none","Uncategorised"]]}) : ""}
      ${Object.keys(this.data.shows).length ? actions(...Object.entries(this.data.shows)
        .filter(([, s]) => !this.memberCategory || this.memberCategory === (s.category ?? "none"))
        .sort(([, a], [, b]) => byName.compare(a.name, b.name))
        .filter(([key]) => !random || !item.shows.includes(key))
        .map(([key, s]) => button("+ " + s.name, "member", key))) : hint("Save a shared show first.")}`}
      </div>`;
  }

  overview(picker, free) {
    return `<div class="setup-tools">${picker}
      ${this.saveButton("Save", "maps")}
    </div>
    <div class="setup-top"><canvas aria-label="3D bulb layout"></canvas>
      <div class="setup-camera">
        ${free.length ? `<button class="unmapped" data-action="unmapped" aria-haspopup="dialog">
          ${icon("warning")}${free.length} not mapped</button>` : ""}
        ${this.field("Rotate", this.angle, (v) => { this.angle = v; }, "range", { max: 360, view: true, compact: true })}
      </div>
    </div>`;
  }

  unmapped() {
    const { free } = coverage(this.layout);
    const available = new Set(free);
    const dialog = document.createElement("dialog");
    dialog.className = "bulb-dialog gaps";
    dialog.setAttribute("aria-labelledby", "gaps-heading");
    dialog.innerHTML = `<h2 id="gaps-heading">${free.length} not mapped</h2>
      ${outputs(this.layout.counts).map((output) => {
        const ids = bulbs(output).filter((n) => available.has(n));
        return ids.length ? `<h3>Output ${output.index}</h3><p>${bulbRanges(ids)}</p>` : "";
      }).join("")}
      <form method="dialog" class="actions"><button class="primary">Close</button></form>`;
    this.main.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  }

  paint(repaintPreview = true) {
    if (this.page === "Buildings") {
      const canvas = this.main.querySelector(".site-layout");
      if (!canvas) return;
      const rows = [...this.setupItems()];
      if (this.item && !this.removing) rows[this.row] = this.item;
      drawSite(canvas, this.data, rows, this.item);
      return;
    }
    const preview = this.main.querySelector("[data-pattern]");
    if (preview) {
      try {
        const { ids, picks } = this.accentSelection();
        const lit = new Set(picks);
        const strip = ids.length <= 80
          ? `<div class="strip">${ids.map((n) => `<i class="${lit.has(n) ? "on" : ""}"></i>`).join("")}</div>`
          : "";
        preview.innerHTML = strip + hint(`${picks.length} of ${ids.length} bulbs · ${picks.slice(0, 16).join(", ")}${picks.length > 16 ? "…" : ""}`);
      } catch (err) {
        preview.textContent = err.message;
      }
    }
    if (this.page === "Editor") {
      if (!this.previewOnly) this.summarize();
      if (repaintPreview) this.paintDock();
      return;
    }
    const picker = this.main.querySelector("#run-scope");
    if (picker) {
      const name = runName(this.layout.runs[this.selected], this.selected);
      picker.selectedOptions[0].textContent = name;
      this.main.querySelector(".run-label").textContent = name;
    }
    const canvas = this.main.querySelector("canvas");
    if (canvas) {
      canvas.width = Math.max(320, canvas.clientWidth * 2);
      canvas.height = Math.max(150, canvas.clientHeight * 2);
    }
    if (this.main.querySelector("[data-zone-editor]")) {
      this.paintZone(canvas);
      return;
    }
    if (!canvas || this.page !== "Setup") return;
    const { runs } = this.layout;
    const index = this.zonesOpen ? -1 : this.selected;
    const paint = (target, list, angle, view, selected) => {
      target.width = Math.max(320, target.clientWidth * 2);
      target.height = Math.max(150, target.clientHeight * 2);
      draw(target, list, angle, view, selected);
    };
    draw(canvas, runs, this.angle, false, index);
    const plan = this.main.querySelector("[data-plan]");
    if (!plan) return;
    const limit = this.main.querySelector("[data-height-limit]");
    if (limit) limit.hidden = !heightLimited(runs, runs[index]);
    paint(plan, runs, 0, true, index);
    const { wall, angle, index: current } = elevation(runs, index);
    paint(this.main.querySelector("[data-elevation]"), wall, angle, "elevation", current);
  }

  devicePicker(key, change) {
    return this.field("Controller", key, change, "select", {
      items: Object.entries(this.data.controllers).map(([id, d]) => [id, d.name]),
      compact: this.page === "Setup",
      actionPicker: true, view: true,
    });
  }

  openMap(key) {
    this.original = undefined;
    this.device = key;
    const d = this.data.controllers[key];
    this.layout = structuredClone(this.data.maps[key] || { counts: d?.counts || [], runs: [] });
    this.zoneIndex = layoutFirstZone(this.layout);
    this.zonesOpen = false;
    this.selected = 0;
  }

  mirrorControls(runs, run) {
    const ids = bulbs(run);
    const middle = ids.slice(Math.floor((ids.length - 1) / 2), Math.floor(ids.length / 2) + 1);
    const guide = hint(`Centre · ${middle.join(" and ")}  /  ${ids.length} visible bulbs`);
    const matches = runs.flatMap((r, i) =>
      r !== run && bulbs(r).length === ids.length ? [[i, runName(r, i)]] : [],
    );
    if (!matches.length) return "";
    const m = this.mirror = { source: matches[0][0], axis: "x", centre: 0, reverse: false };
    const field = (name, key, type, options = {}) =>
      this.field(name, m[key], (v) => { m[key] = v; }, type, { ...options, view: true });
    return `<details class="guide"><summary>Mirror another run</summary>${guide}
      ${field("Copy from", "source", "select", { items: matches })}
      <div class="form">
      ${field("Reflect across", "axis", "select", { items: [["x", "Left / right"], ["y", "Front / rear"]] })}
      ${this.field("Centre line", 0, (value) => { m.centre = value / distanceScale(this.layout); }, "number",
        { min: -65536, max: 65536, decimal: true, view: true })}</div>
      ${field("Wired in reverse", "reverse", "checkbox")}
      ${actions(button("Mirror placement", "mirrorRun", "", "primary"))}</details>`;
  }

  setupTabs() {
    const current = this.page === "Setup" ? (this.zonesOpen ? "zones" : "sections") : this.page.toLowerCase();
    const views = [["sections", "Track Sections"], ["zones", "Show Zones"],
      ["buildings", "Buildings"], ["categories", "Show Categories"], ["attributes", "Custom Attributes"], ["controllers", "Controllers"]];
    return `<div class="setup-tabs" role="group" aria-label="Setup pages">
      ${views.map(([key, name]) => `<button type="button" data-action="setupView" data-arg="${key}"
        aria-label="${name}" title="${name}" aria-pressed="${current === key}">
        ${icon(key)}<span>${name}</span></button>`).join("")}</div>`;
  }

  mapper() {
    const device = this.data.controllers[this.device];
    if (!Object.keys(this.data.controllers).length) return hint("Add a controller to start mapping.");
    const picker = this.devicePicker(this.device, (key) => this.act("mapDevice", key));
    if (!device || !device.counts.length)
      return picker + hint("Output counts are unavailable. Check the controller settings and refresh.");
    if (!same(device.counts, this.layout.counts))
      return (
        picker +
        hint(
          "Outputs changed. Your saved map has been preserved. Check the controller before remapping.",
        ) +
        button("Start replacement map", "resetMap")
      );
    const { runs } = this.layout;
    const run = runs[this.selected];
    const { free } = coverage(this.layout);
    const header = this.overview(picker, free);
    if (this.zonesOpen) return header + `<div class="paper">${this.zoneEditor(device)}</div>`;
    const full = !free.length || runs.length >= 512;
    const add = `<button class="primary" aria-label="Add section" title="Add section" data-action="addRun" ${full ? "disabled" : ""}>${run ? "+" : "Add section"}</button>`;
    if (!run) return header + `<div class="paper">${add}</div>`;
    const side = this.field("Side", run.side ?? "", (value) => {
      if (!value) return;
      run.side = value;
      arrange(runs);
      this.markEdited();
      this.render();
    }, "select", { items: [...(!run.side ? [["", "Side"]] : []), ...sides.map((s) => [s, s])], view: true, compact: true });
    const canSplit = run.start !== run.end && runs.length < 512;
    return header + `<div class="paper">
      <div class="section-choice">${this.scopePicker()}${add}</div>
      <div class="section-line">
        <button class="range-summary" data-action="editBulbs" aria-label="Edit bulbs" title="Edit bulbs"
          aria-description="First bulb ${run.start}, last bulb ${run.end}">
          <span title="First bulb">${run.start}</span><span title="Last bulb">${run.end}</span>
          ${run.hidden ? "<small>Hidden section</small>" : run.skip.length ?
            `<small>Excluded · ${bulbRanges([...run.skip].sort((a, b) => a - b))}</small>` : ""}
        </button>${side}
        <button class="rename" data-action="rename" aria-label="Rename section" title="Rename section"
          aria-expanded="false">${icon("pencil")}</button>
      </div>
      <div data-description hidden>${this.field("Description", run.name, (value) => { run.name = value; }, "text",
        { compact: true, placeholder: `Section ${this.selected + 1}` })}</div>
      ${run.hidden ? "" : this.placement(runs, run)}
      ${canSplit ? `<details class="guide" data-split><summary>Split section</summary>
        ${run.peak ? hint("Splitting replaces this gable with two straight slopes.") : ""}
        ${this.field("First bulb of second section", "", () => {}, "text", { view: true })}
        ${button("Split here", "splitRun")}</details>` : ""}
      ${actions(button("Remove section", "removeRun", "", "remove"))}
      </div>`;
  }

  measurements() {
    const dialog = document.createElement("dialog");
    const measure = this.layout.measure;
    dialog.className = "bulb-dialog";
    dialog.setAttribute("aria-labelledby", "units-heading");
    dialog.innerHTML = `<form>
      <h2 id="units-heading">Measurements</h2>
      <label>Units<select>
        <option value="">Bulb spacings</option><option value="ft">Feet</option><option value="m">Metres</option>
      </select></label>
      <label><span></span><input type="number" inputmode="decimal" min="0.01" max="1000" step="any" required></label>
      <div class="actions"><button type="button">Cancel</button><button class="primary" type="submit">Done</button></div>
    </form>`;
    const unit = dialog.querySelector("select"), spacing = dialog.querySelector("input");
    unit.value = measure?.unit ?? "";
    const refresh = () => {
      const feet = unit.value === "ft";
      spacing.parentElement.hidden = spacing.disabled = !unit.value;
      spacing.previousElementSibling.textContent = feet ? "Bulb spacing (in)" : "Bulb spacing (cm)";
      spacing.value = measure ? measure.unit === unit.value ? measure.spacing
        : display(measure.spacing * (feet ? 1 / 2.54 : 2.54)) : "";
    };
    refresh();
    unit.onchange = refresh;
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.querySelector("form").onsubmit = (event) => {
      event.preventDefault();
      if (unit.value) this.layout.measure = { unit: unit.value, spacing: spacing.valueAsNumber };
      else delete this.layout.measure;
      dialog.close();
      this.markEdited();
      this.render();
    };
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    this.main.append(dialog);
    dialog.showModal();
  }

  placement(runs, run) {
    const value = run.join ? String(run.join.end) : run.automatic ? "auto" : "manual";
    const sources = runs.slice(0, this.selected).flatMap((other, i) =>
      other.hidden ? [] : [[String(other.end), `${runName(other, i)} · #${other.end}`]]);
    const placement = this.field("Start at", value, (choice, input) => {
      if (choice === "auto" && !window.confirm("Replace this section’s placement with automatic positioning?")) {
        input.value = value;
        return;
      }
      run.automatic = choice === "auto";
      if (choice === "manual" || run.automatic) delete run.join;
      else run.join = { end: Number(choice), height: true };
      arrange(runs);
      this.markEdited();
      this.render();
    }, "select", { view: true, items: [
      ...(run.side ? [["auto", "Automatic"]] : []),
      ["manual", run.side ? "Side offset" : "Current position"], ...sources,
    ] });
    const unit = this.layout.measure?.unit ?? "spacings";
    return `<div class="geometry-panes">
      <div><div class="geometry-title"><h3>Layout</h3>
        <button aria-label="Measurements" title="Measurements" data-action="measure">${icon("ruler")}${escape(unit)}</button>
      </div><canvas data-plan aria-label="Layout preview"></canvas>
        ${run.side || sources.length ? placement : ""}
        ${run.automatic ? "" : this.layoutControls(runs, run)}
      </div>
      <div><div class="geometry-title"><h3>Elevation</h3></div>
        <canvas data-elevation aria-label="Elevation preview"></canvas>
        ${this.heightControls(runs, run)}
      </div></div>`;
  }

  layoutControls(runs, run) {
    const directions = ["To rear", "Rear right", "Right", "Front right", "To front", "Front left", "Left", "Rear left"];
    const custom = !Number.isInteger(run.direction);
    const heading = this.field("Direction", custom ? "custom" : run.direction, (choice) => {
      const box = this.main.querySelector("[data-bearing]");
      const input = box.querySelector("input");
      box.hidden = choice !== "custom";
      if (!box.hidden) {
        input.focus();
        input.select();
        return;
      }
      reshape(runs, run, () => { run.direction = Number(choice); });
      input.value = run.direction * 45;
      input.setCustomValidity("");
      this.markEdited();
    }, "select", { view: true, items: [...directions.map((name, i) => [i, name]), ["custom", "Custom angle"]] });
    const bearing = this.field("Angle (°)", display(run.direction * 45), (value) => {
      if (value < 0 || value > 360) throw Error("Choose an angle from 0 to 360 degrees.");
      reshape(runs, run, () => { run.direction = value % 360 / 45; });
    }, "number", { max: 360, decimal: true });
    const scale = distanceScale(this.layout);
    const offset = (key, label) => this.field(label, display(sideOffsets(runs, run)[key] * scale),
      (amount) => {
        placeOnSide(runs, run, { ...sideOffsets(runs, run), [key]: amount / scale });
        arrange(runs);
      }, "number", { min: -65536 * scale, max: 65536 * scale, decimal: true });
    return `${heading}<div data-bearing ${custom ? "" : "hidden"}>${bearing}</div>
      ${run.side && !run.join ? `<div class="form">${offset("along", "Along side")}${offset("inset", "Inset")}</div>` : ""}
      ${this.mirrorControls(runs, run)}`;
  }

  heightControls(runs, run) {
    const count = bulbs(run).length;
    const { low, shape, angle } = profile(run);
    const scale = distanceScale(this.layout);
    const follow = run.join ? this.field("Match height", run.join.height, (enabled) => {
      run.join.height = enabled;
      arrange(runs);
      this.markEdited();
      this.render();
    }, "checkbox", { view: true }) : "";
    const height = this.field("Lowest bulb", display(low * scale), (value) => {
      setLow(run, value / scale);
      arrange(runs);
    }, "number", { decimal: true, max: 65536 * scale });
    const shapes = ["Level", "Uphill", "Downhill"];
    if (count > 2 || shape === "Gable") shapes.push("Gable");
    const type = this.field("Shape", shape, (choice) => {
      const current = profile(run).angle;
      const slope = choice === "Level" ? 0 : current > 0 && current < 90 ? current : 30;
      reshape(runs, run, () => setSlope(run, choice, slope));
      this.markEdited();
      this.render();
    }, "select", { view: true, items: shapes.map((name) => [name, name]) });
    const pitch = this.field("Slope (°)", angle === null ? "" : display(angle), (value) => {
      reshape(runs, run, () => setSlope(run, shape, value));
    }, "number", { decimal: true, max: 90, optional: angle === null, placeholder: "Set angle" });
    return `${count > 1 ? type : ""}
      ${follow}
      ${run.join?.height ? `<p class="help" role="status" data-height-limit hidden>Lowest bulb at ground level. Raise the previous section or reduce the slope to match.</p>` : ""}
      <div class="form">
        ${run.join?.height ? "" : height}
        ${shape === "Level" ? "" : pitch}
      </div>`;
  }

  zoneSuggestions(items, native, open) {
    const suggestions = suggestedZones(items, native);
    return suggestions.length ? `<details class="guide" ${open ? "open" : ""}>
      <summary>Suggested from Gemstone · ${suggestions.length}</summary>
      ${suggestions.length > 1 ? button("Add all suggestions", "suggestAll", "", "primary") : ""}
      <div class="zone-list">${suggestions.map((zone) => {
        const { sections, unmapped } = zoneSections(this.layout.runs, zone.bulbs);
        return `<button type="button" data-action="suggest" data-arg="${escape(zone.zone)}">
          <span>${escape(zone.name)} · ${bulbCount(zone.bulbs.length)}<small>${escape(sectionLabels(sections, unmapped))}</small></span>
          <span>Add</span></button>`;
      }).join("")}</div></details>` : "";
  }

  zoneEditor(device) {
    const { runs, show_zones: items = [] } = this.layout;
    const item = items[this.zoneIndex];
    const native = visibleNative(device, runs);
    const suggested = this.zoneSuggestions(items, native, !items.length);
    const refresh = `<button type="button" data-action="checkZones" title="Refresh Gemstone zones"
      aria-label="Refresh Gemstone zones">${icon("refresh")}</button>`;
    const add = `<button type="button" data-action="addShowZone" class="primary" title="Add Show Zone"
      aria-label="Add Show Zone">${item ? "+" : "Add Show Zone"}</button>`;
    const header = `<div data-zone-suggestions>${suggested}</div>`;
    if (!item) return header + `<div class="zone-link">${add}${refresh}</div>`;
    const refreshSuggestions = () => {
      const list = this.main.querySelector("[data-zone-suggestions]");
      list.innerHTML = this.zoneSuggestions(items, native, list.querySelector("details")?.open);
    };
    // Restore an explicit link when toggling sections back to the original membership.
    const original = { key: item.zone, bulbs: new Set(item.bulbs) };
    const setMembers = (members) => {
      checkVisible(members, runs);
      item.bulbs = members;
      if (original.key && members.length === original.bulbs.size && members.every((n) => original.bulbs.has(n)))
        item.zone = original.key;
      else delete item.zone;
      refreshSuggestions();
    };
    this.updateMembers = members => {
      setMembers(members);
      this.markEdited();
      this.render();
    };
    const review = items.findIndex((zone) =>
      zone !== item && zoneLink(zone, native).status === "Needs attention");
    return header + `<div data-zone-editor>
      ${review < 0 ? "" : actions(button(`Needs attention · Review ${items[review].name}`, "pickZone", review))}
      <div class="section-choice">${this.scopePicker(items)}${add}</div>
      <div class="zone-heading">${this.field("Show Zone name", item.name, (value) => {
        item.name = value;
        refreshSuggestions();
      })}
      <output data-zone-count></output>
      <button type="button" data-action="starZone" aria-pressed="${!!item.favourite}" title="Favourite zone"
        aria-label="Favourite zone">${item.favourite ? "★" : "☆"}</button></div>
      ${runs.some((r) => !r.hidden) ? `<div class="inline"><h3>Sections</h3>
        ${runs.some(r => r.side && !r.hidden) ? button("Select by elevation", "visualZone") : ""}</div>
        <div class="zone-runs">${runs.map((run, i) => run.hidden ? "" : `<div data-index="${i}">${this.field(runName(run, i), false, (checked) => {
          const next = new Set(item.bulbs);
          for (const n of bulbs(run)) {
            if (checked) next.add(n);
            else next.delete(n);
          }
          setMembers([...next]);
          const field = this.main.querySelector("[data-zone-editor] details input");
          field.value = bulbRanges(item.bulbs);
          field.setCustomValidity("");
        }, "checkbox")}</div>`).join("")}</div>` : ""}
      <div class="zone-link"><div class="zone-status" role="status"></div>${refresh}</div>
      <details class="guide"><summary>Advanced</summary>
        ${this.field("Bulb ranges", bulbRanges(item.bulbs), (value) => {
          setMembers(numbers(value, sum(device.counts)));
        }, "text", { length: 400000, placeholder: "1–5, 8, 12" })}
      </details>
      ${actions(button("Remove Show Zone", "removeShowZone", "", "remove"))}
    </div>`;
  }

  paintZone(canvas) {
    const { runs, show_zones: items } = this.layout;
    const item = items[this.zoneIndex];
    const device = this.data.controllers[this.device];
    const { sections } = zoneSections(runs, item.bulbs);
    const picker = this.main.querySelector("#zone-scope");
    picker.selectedOptions[0].textContent = zoneTitle(item);
    this.main.querySelector(".run-label").textContent = zoneTitle(item);
    this.main.querySelectorAll(".zone-runs input").forEach((input) => {
      const i = Number(input.closest("[data-index]").dataset.index);
      input.checked = sections[i].all;
      input.indeterminate = sections[i].count > 0 && !sections[i].all;
    });
    this.main.querySelector("[data-zone-count]").textContent =
      bulbCount(item.bulbs.length);
    if (canvas) {
      const lit = new Map(item.bulbs.map((n) => [n, "#ffda86"]));
      const mapped = runs.map((run) => ({ ...run, controller: this.device }));
      draw(canvas, mapped, this.angle, false, -1, new Map([[this.device, lit]]));
    }
    const status = this.main.querySelector(".zone-status");
    try {
      checkVisible(item.bulbs, runs);
    } catch (error) {
      status.dataset.state = "Needs attention";
      status.textContent = error.message;
      return;
    }
    const link = zoneLink(item, visibleNative(device, runs));
    status.dataset.state = link.status;
    let detail = "";
    if (!item.bulbs.length) {
      status.textContent = "";
      return;
    }
    if (link.key) {
      const issue = effectIssue(device);
      detail = `<p>Gemstone · ${escape(link.native.name)}</p>` +
        (issue ? hint(issue) : "");
    } else if (item.zone) {
      detail = hint("The linked app zone changed or disappeared. Check its bulbs before linking again.") +
        (link.matches.length ? "" : button("Forget link", "unlinkZone"));
    }
    if (link.matches.length > 1 || (!link.key && link.matches.length)) {
      detail += hint("Choose the Gemstone zone with the intended animation order.") +
        actions(...link.matches.map(([key, zone]) =>
          button(`Link ${zone.name} · ${bulbRanges(zone.bulbs)}`, "linkZone", key, "", key === link.key)));
    } else if (!link.matches.length) {
      detail += `<p>For effects, create a zone in the Gemstone app, then refresh Gemstone zones.</p>
        <p>Suggested name · <strong>${escape(item.name)}</strong></p>
        <code>${bulbRanges([...item.bulbs].sort((a, b) => a - b))}</code>`;
    }
    status.innerHTML = `<strong>${link.status}</strong>${detail}`;
  }

  mapDocument() {
    const layout = structuredClone(this.layout);
    layout.runs.forEach((r, i) => { r.name = runName(r, i); });
    const native = visibleNative(this.data.controllers[this.device], layout.runs);
    const names = new Set();
    for (const item of layout.show_zones ?? []) {
      const name = item.name.trim().toLowerCase();
      if (!name || names.has(name)) throw Error("Give each Show Zone a unique name.");
      names.add(name);
      if (!item.bulbs.length) throw Error(`Choose bulbs for “${item.name}” or remove the empty Show Zone.`);
      try {
        checkVisible(item.bulbs, layout.runs);
      } catch (error) {
        throw Error(`Check Show Zone “${item.name}”. ${error.message}`);
      }
      const link = zoneLink(item, native);
      if (link.key) item.zone = link.key;
    }
    return layout;
  }

  newGroup(key) {
    const d = this.data.controllers[key];
    return {
      name: "",
      targets: [{ controller: key, counts: d.counts, bulbs: [] }],
      colors: [0x56b6ff],
      level: 255,
      speed: 128,
      reverse: false,
    };
  }

  target(group) {
    return group.targets[this.targetIndex.get(group) ?? 0];
  }

  checkConflict(target, ids) {
    const others = this.item.groups.flatMap(parts)
      .filter((t) => t !== target && t.controller === target.controller);
    const occupied = new Set(others.flatMap((t) => t.bulbs));
    const conflict = ids.find(n => occupied.has(n));
    if (conflict) {
      const hit = overlaps(this.item.groups,{...target,bulbs:[conflict]},target)[0];
      throw Error(`Bulb ${conflict} is already in another group or selection · ${groupTitle(hit.group,hit.index)} · ${this.partName(hit.target)}.`);
    }
  }

  accentSelection() {
    const group = this.target(this.item.groups[this.selected]);
    const { source } = this.pattern;
    let ids;
    if (source.startsWith("zone/")) ids = this.groupZones(group)[Number(source.slice(5))].bulbs;
    else if (source.startsWith("run/")) ids = bulbs(this.data.maps[group.controller].runs[Number(source.slice(4))]);
    else {
      const hidden = hiddenBulbs(this.groupRuns(group));
      ids = bulbs(outputs(group.counts).find((r) => r.index === Number(source))).filter((n) => !hidden.has(n));
    }
    const picks = accents(ids, this.pattern, group.bulbs);
    if (!picks.length) throw Error("No bulbs match. Check the selection and offset.");
    return { ids, picks };
  }

  patternControls(group, runs) {
    const zones = this.groupZones(group);
    const items = [
      ...zones.map((zone, i) => [`zone/${i}`, `Show Zone · ${zoneTitle(zone)}`]),
      ...runs.flatMap((r, i) => r.hidden ? [] : [[`run/${i}`, runName(r, i)]]),
      ...outputs(group.counts).map((r) => [String(r.index), `Output ${r.index} · ${r.start}–${r.end}`]),
    ];
    if (this.pattern?.group !== group || this.pattern.controller !== group.controller) {
      const index = zones.indexOf(this.currentZone(group));
      const source = items[index < 0 ? 0 : index][0];
      this.pattern = { group, controller: group.controller, source, anchor: "ends", spacing: 4, width: 1, offset: 0 };
    }
    const p = this.pattern;
    const field = (title, key, type, options) =>
      this.field(title, p[key], (v) => { p[key] = v; }, type, { ...options, view: true });
    return `<details class="guide"><summary>Spacing and symmetry</summary>
      ${field("Pattern area", "source", "select", { items })}
      ${field("Pattern origin", "anchor", "select", { items: [
        ["ends", "Both ends inward"], ["centre", "Centre outward"],
        ["start", "From the first bulb"], ["reflect", "Mirror selected bulbs"],
      ] })}
      ${hint("Spacing counts from one group start to the next. Mirror uses your existing picks instead. Mapped sections skip hidden bulbs.")}
      <div class="form">
      ${field("Spacing", "spacing", "number", { min: 1, max: 65536 })}
      ${field("Group size", "width", "number", { min: 1, max: 65536 })}
      ${field("Offset", "offset", "number", { max: 65536 })}</div>
      <output data-pattern aria-live="polite"></output>
      ${actions(button("Use pattern", "pattern", "replace", "primary"), button("Add to selection", "pattern", "add"))}
      </details>`;
  }

  showPreviewInfo(open) {
    const toggle = this.main.querySelector("#preview .info");
    if (!toggle) return;
    toggle.setAttribute("aria-expanded", String(open));
    this.main.querySelector("#preview-info").hidden = !open;
  }

  renderDock(session) {
    const dock = this.main.querySelector("#preview");
    this.previewSize.observe(dock);
    const live = session?.kind === "preview" && (!this.previewOnly || this.previewToken === session.token);
    const own = live && session.mine && session.token === this.previewToken;
    const count = controllerCount(this.item);
    const scope = count === 1 ? "the controller" : count === 2 ? "both controllers" : `all ${count} controllers`;
    const notes = [];
    let extra = "";
    if (!live) {
      notes.push(count ? `Preview live replaces playback on ${scope} in this show.`
        : "Add a group before previewing live.");
    }
    if (session?.restoring) {
      notes.push(session.power_off ? "Shutdown pending." : "Restoration pending.", "Check the controller connection and retry.");
      extra = button("Retry", "stop");
    } else if (own) {
      notes.push("Apply & restart sends the whole show. Stop or Preview here restores previous playback.",
        "Edits renew the 15-minute idle limit automatically.");
      extra = idleWarning();
    } else if (live) {
      notes.push("A preview is already running. Stop it before starting another.");
    } else if (session) {
      const identifying = session.kind === "identify";
      notes.push(identifying ? "Identifying bulbs." : session.kind === "preview" ? "Another preview is active." : `Playing ${session.name}.`,
        identifying || session.kind === "preview" ? "End it on Home before previewing live." :
          "Use Power on Home to turn off playback before previewing live.");
      extra = identifying ? (session.mine ? button("Extend", "extend") : "") + button("Stop", "stop", "", "stop") : "";
    }
    const destination = live
      ? `<button type="button" class="destination" data-action="stop" ${session.restoring ? "disabled" : ""}
          aria-describedby="preview-info">${icon("here")}Preview here</button>`
      : `<button type="button" class="destination" data-action="preview" ${session || !count ? "disabled" : ""}
          aria-describedby="preview-info">${icon("live")}Preview live</button>`;
    const cinema = this.camera.expanded;
    dock.classList.toggle("cinema", !!cinema);
    dock.classList.remove("quiet");
    stopPainting(this.camera);
    const [section, key] = this.previewOnly?.split("/") ?? [];
    const title = !cinema ? "" : `<div class="screen-title">
      ${this.previewOnly ? button("Back to shows", "nav", "Shows") : button("Close", "shrink")}
      <strong>${escape(this.item.name)}</strong>
      ${this.previewOnly && !live ? button("Edit", section, key) : ""}</div><div class="cinema-error" role="alert"></div>`;
    const header = title + `<div class="preview-bar">
      <button type="button" class="info" data-action="info" aria-label="Preview information"
        aria-expanded="false" aria-controls="preview-info">${icon("info")}</button>
      ${live || this.selected === -1 || this.camera.full || cinema ? "" : '<select class="wall-picker" aria-label="Group elevation" hidden></select>'}
      ${live ? "" : `<button data-action="pause" aria-label="Pause animation" hidden></button>
        ${!cinema ? `<button data-action="expand" aria-label="Expand preview">${icon("expand")}</button>` : ""}`}
      ${extra}${destination}</div>
      <div id="preview-info" hidden>
        ${live ? "" : '<span data-description></span>'}
        ${notes.map((note) => `<span>${escape(note)}</span>`).join("")}
        ${own ? '<span data-idle hidden>Preview ending soon. Choose Extend to keep watching.</span>' : ""}
      </div>`;
    if (live) {
      dock.innerHTML = header + (session.restoring ? "" :
        `<div class="live-actions">
          <button type="button" class="stop" data-action="stop" aria-label="Stop live preview">${icon("stop")}Stop</button>
          ${own ? `<button type="button" class="apply" data-action="preview">${icon("right")}Apply &amp; restart</button>` : ""}
        </div>`);
    } else {
      const overview = this.selected === -1 || cinema;
      const full = overview || this.camera.full;
      dock.innerHTML = header + `<div class="scene"><canvas role="img"></canvas><span></span></div>
        <div class="view-bar">${full ? cameraControls() +
          (cinema ? `<button data-action="camera" data-arg="reset" aria-label="Reset view">${icon("reset")}</button>` : "") :
          `<button type="button" data-action="tuneBulb" aria-label="Edit individual bulbs" title="Edit individual bulbs"
            aria-haspopup="dialog">${icon("bulbs")}</button>`}
          ${overview ? "" : `<div class="views" role="group" aria-label="On-screen view">
            ${button("Editing", "view", "editing", "", !full)}
            ${button("Full 3D", "view", "full", "", full)}
          </div>`}
        </div>`;
    }
    this.countdown();
    this.paintDock();
  }
  paintDock() {
    const dock = this.main.querySelector("#preview");
    if (!dock) return;
    const group = this.item.groups[this.selected];
    const active = group && { ...group, target: this.target(group) };
    this.camera.choose = index => this.act("selectTarget", index);
    const editable = active && same(active.target.counts, this.data.controllers[active.target.controller]?.counts);
    paintPreview(dock, this.data, this.item, this.camera.expanded ? null : active, this.camera, group && groupName(group, this.selected),
      editable ? (n) => this.act("tuneBulb", n) : null);
  }

  fold(key, title, body) {
    return `<details class="fold" data-fold="${key}" ${this.expanded.has(key) ? "open" : ""}>
      <summary>${icon(key)}<span><span data-title>${title}</span><span data-summary="${key}"></span></span>${icon("chevron")}</summary>
      ${body}</details>`;
  }

  summarize() {
    const g = this.item.groups[this.selected];
    if (!g) return;
    this.main.querySelector("#show-scope").selectedOptions[0].textContent = this.scopeName(g, this.selected);
    const target = this.target(g);
    const summary = (key, html) => {
      const node = this.main.querySelector(`[data-summary="${key}"]`);
      if (node) node.innerHTML = html;
    };
    const dot = (color, name = "") => {
      const label = `${name}${rgb(color & 0xffffff)} · White ${color >>> 24}`;
      return `<i role="img" aria-label="${label}" title="${label}" style="background:${rgb(color)}"></i>`;
    };
    const overrides = sum(g.targets.map((part) => Object.keys(part.bulb_levels ?? {}).length));
    summary("colours", g.colors.slice(0, 6).map((color,i) => dot(colourWord(color,colourLevel(g,i)))).join("") +
      (g.colors.length > 6 ? `+${g.colors.length - 6}` : "") +
      `<span>${icon("brightness")} ${percent(g.level)} group</span>` +
      (overrides ? `<span>${overrides} bulb override${overrides === 1 ? "" : "s"}</span>` : ""));
    const title = this.main.querySelector('[data-fold="animation"] [data-title]');
    if (title) title.textContent = `Animation · ${g.animation ? effectName(g.animation) : "Static"}`;
    summary("animation", g.animation
      ? `${modeOf(g.animation)}${hasMotion(g) ? ` · Speed ${g.speed}` : ""} · ${g.reverse ? "Reverse" : "Forward"} ${dot(g.background ?? 0, "Background ")}`
      : g.colors.length === 1 ? "Fixed colour" : g.mirror_colors ? "Mirrored palette" : "Repeating palette");
    for (const row of this.main.querySelectorAll(".palette-row")) {
      const key = row.dataset.word, word = colourValue(g, key);
      row.querySelector("i").style.background = rgb(word);
      row.querySelector("output").textContent = percent(colourLevel(g,key));
      if (row.hasAttribute("data-slot")) row.querySelector("strong").textContent = this.paletteTitle(word);
    }
    for (const strip of this.main.querySelectorAll("[data-colour]")) {
      const key = strip.dataset.colour;
      const color = colourValue(g, key);
      const saved = this.favouriteKey(color);
      const star = strip.querySelector("[data-action=favourite]");
      const title = saved ? "Remove favourite" : "Save favourite";
      star.title = title;
      star.setAttribute("aria-label", title);
      star.textContent = saved ? "★" : "☆";
      for (const swatch of strip.querySelectorAll("[data-action=swatch]"))
        swatch.setAttribute("aria-pressed", String(swatch.dataset.arg === `${key}/${color}`));
    }
    this.updateBulbControls(g);
    const current = this.currentZone(target);
    const selector = this.main.querySelector(".selection-switch select");
    if (selector) selector.selectedOptions[0].textContent = `${selector.selectedIndex + 1}. ${this.targetLabel(target)}`;
    const picker = this.main.querySelector("[data-show-zone] select");
    if (picker) picker.value = current ? String(this.groupZones(target).indexOf(current)) : "";
    summary("bulbs", escape(this.membership(g)));
  }

  targetLabel(part) {
    const d = this.data.controllers[part.controller];
    const zone = this.currentZone(part)?.name ?? (part.zone ? d?.native[part.zone]?.name ?? "Missing zone" : "");
    return [d?.name ?? "Missing controller", zone, part.bulbs.length ? bulbCount(part.bulbs.length) : "Choose bulbs"].filter(Boolean).join(" · ");
  }

  membership(group) {
    if (group.targets.length === 1) return this.targetLabel(group.targets[0]);
    const count = new Set(group.targets.map((t) => t.controller)).size;
    return `${group.targets.length} selections · ${count} controller${count === 1 ? "" : "s"} · ${bulbCount(bulbTotal(group))}`;
  }

  selectionSwitcher(group) {
    if (group.targets.length < 2) return "";
    return this.field("Editing selection", this.targetIndex.get(group) ?? 0,
      (v) => this.act("selectTarget", v), "select", {
        actionPicker: true, view: true, items: group.targets.map((t, i) => [i, `${i + 1}. ${this.targetLabel(t)}`]),
      });
  }

  availableZones() {
    return Object.entries(this.data.controllers).flatMap(([controller, device]) => {
      const target = { controller, counts: device.counts };
      const zones = this.groupZones(target);
      return zones.length ? [{ device, target, zones }] : [];
    });
  }

  partName(target) {
    const zone = this.currentZone(target);
    const app = this.data.controllers[target.controller]?.native?.[target.zone];
    if (zone) return zone.name;
    if (target.zone) return app?.name ?? "Missing zone";
    const ranges = bulbRanges(target.bulbs);
    return !target.bulbs.length ? "Choose bulbs" : "Bulbs " + (ranges.length > 42 ? ranges.slice(0,39)+"…" : ranges);
  }

  memberRows(group) {
    const controllers = new Set(group.targets.map(t => t.controller));
    const rows = [...controllers].map(key => {
      const device = this.data.controllers[key];
      return `<h3>${escape(device?.name ?? "Missing controller")}</h3>` + group.targets.map((t,i) => {
        if (t.controller !== key) return "";
        const name = escape(this.partName(t));
        const control = (label,action,symbol) => `<button data-action="${action}" data-arg="${i}" title="${label}"
          aria-label="${label} ${name}">${icon(symbol)}</button>`;
        return `<div class="member-line"><button class="part-focus" data-action="focusPart" data-arg="${i}"
          ${t === this.target(group) ? 'aria-current="true"' : ""}><span>${name}
          <small>${bulbCount(t.bulbs.length)}</small></span></button>
          ${control("Edit","editPart","pencil")}${t.bulbs.length || group.targets.length > 1 ? control("Remove","dropPart","remove") : ""}</div>`;
      }).join("");
    });
    const offers = combinations(group,this.data).map(({zone,count},i) =>
      button(`Combine ${count} selections into ${zone.name}`,"combine",i,"offer"));
    return `<div class="members">${rows.join("")}${offers.join("")}
      ${this.undoMembership ? button("Undo selection change","undoMembership") : ""}</div>`;
  }

  // Each proposal replaces just the requested selection, or appends one.
  // Review all affected groups before swapping the in-memory document.
  assign(group, additions, replace, label, dialog = null, zones = [], patternSource) {
    const old = this.item.groups;
    let plan;
    try {
      plan = planSelection(old,group,additions,replace,this.data);
    } catch (error) {
      if (!dialog) throw error;
      dialog.querySelector("[role=alert]").textContent = error.message;
      return;
    }
    const accept = () => {
      this.undoMembership = {groups:old,selected:this.selected, index:group.targets.indexOf(this.target(group))};
      // Keep the editing context when a reviewed change replaces the group.
      const previous = this.target(group);
      this.item.groups = plan.groups;
      this.selected = plan.selected;
      const edited = plan.groups[plan.selected];
      this.targetIndex.set(edited,plan.index);
      if (this.renderedGroup === group) this.renderedGroup = edited;
      if (this.modeMemory.has(group)) this.modeMemory.set(edited,this.modeMemory.get(group));
      if (previous === replace && this.pattern?.group === previous && !zones.length) {
        this.pattern.group = edited.targets[plan.index];
        if (patternSource) this.pattern.source = patternSource;
      }
      const open = new Set([...this.main.querySelectorAll(".fold[open]")].map(el => el.dataset.fold));
      open.add("bulbs");
      this.groupFolds.set(edited,open);
      additions.forEach((addition,i) => {
        const part = edited.targets[plan.index+i];
        if (zones[i]) {
          this.zoneChoices.set(part,zones[i]);
          if (group.animation) this.modeMemory.set(part,{static:{bulbs:[...zones[i].bulbs]}});
        }
      });
      this.camera.side = null;
      this.pendingBulbs = null;
      dialog?.close();
      this.markEdited(true);
      this.render();
      this.main.querySelector(".member-line [aria-current]")?.scrollIntoView({block:"nearest"});
    };
    if (!plan.changes.length) return accept();
    const moved = plan.changes.filter(c => c.group !== group).reduce((n,c) => n+c.taken.length,0);
    const free = additions.reduce((n,t) => n+t.bulbs.length,0) - plan.changes.reduce((n,c) => n+c.taken.length,0);
    const review = document.createElement("dialog");
    review.className = "bulb-dialog transfer";
    review.setAttribute("aria-label","Review selections");
    const title = moved ? `Move ${bulbCount(moved)} to ${groupName(group,this.selected)}?` : "Combine selections?";
    review.innerHTML = `<h2>${escape(title)}</h2><p>${escape(label)}${free ? " · " + free + " available" : ""}</p>
      ${plan.changes.map(({group:owner,index,source,taken,retained}) => {
        const d = this.data.controllers[source.controller];
        const remainder = retained.map(t => this.partName(t)).join(", ");
        return `<div class="impact"><strong>${escape(groupTitle(owner,index))}</strong>
          <small>${escape(d.name)} · ${escape(this.partName(source))} · ${bulbCount(taken.length)}</small>
          ${remainder ? `<small>Keep ${escape(remainder)}</small>` : ""}</div>`;
      }).join("")}
      ${plan.empty.map(name => `<p><strong>${escape(name)} will be empty and removed.</strong></p>`).join("")}
      ${hint("Changing selections can restart colour order and animation timing.")}
      <div class="actions"><button>Cancel</button><button class="primary">${moved ? "Move &amp; add" : "Combine"}</button></div>`;
    review.querySelector("button").onclick = () => review.close();
    review.querySelector(".primary").onclick = () => {review.close();accept();};
    this.main.append(review);
    review.onclose = () => review.remove();
    review.showModal();
  }

  assignBulbs(group,target,ids,levels=target.bulb_levels,source) {
    const replacement = {...target};
    selectBulbs(replacement,ids,levels);
    this.assign(group,[replacement],target,bulbRanges(ids),null,[],source);
  }

  chooseZones(group) {
    const dialog = document.createElement("dialog");
    dialog.className = "bulb-dialog";
    dialog.setAttribute("aria-label", "Show Zones");
    const options = [];
    const rows = this.availableZones().map(({ device, target, zones }) => {
      const labels = zones.map((zone) => {
        const link = zoneLink(zone, device.native ?? {});
        const hits = overlaps(this.item.groups, {...target,bulbs:zone.bulbs});
        const free = zone.bulbs.length - hits.reduce((n,h) => n+h.taken.length,0);
        const already = hits.length === 1 && hits[0].group === group && !free &&
          hits[0].target.bulbs.length === zone.bulbs.length;
        const reason = already ? "Already in this group" : group.animation && !link.key ? "Static only"
          : group.animation ? effectIssue(device) : "";
        const detail = [hits.length ? `${free} of ${zone.bulbs.length} available` : bulbCount(free),
          ...hits.map(h => `${groupTitle(h.group,h.index)} · ${this.partName(h.target)} (${h.taken.length})`)].join(" · ");
        options.push({target,zone,link,reason,detail});
        return `<label class="check"><input type="checkbox"><span>${escape(zoneTitle(zone))}<small></small></span></label>`;
      });
      return `<h3>${escape(device.name)}</h3><div class="zone-runs">${labels.join("")}</div>`;
    });
    dialog.innerHTML = `<h2>Show Zones</h2>${options.some(o => o.zone.favourite) ? '<label class="check"><input type="checkbox" data-stars>Favourites only</label>' : ""}<div class="zone-choices">${rows.join("")}</div>
      <div role="alert"></div><div class="actions"><button>Cancel</button><button class="primary">Add</button></div>`;
    const boxes = [...dialog.querySelectorAll(".zone-choices input")];
    const add = dialog.querySelector(".primary");
    const selected = () => options.filter((_, i) => boxes[i].checked);
    const current = this.target(group);
    const replace = !current.bulbs.length;
    const update = () => {
      const picks = selected();
      dialog.querySelector("[role=alert]").textContent = "";
      const used = new Map();
      for (const { target, zone } of picks) {
        if (!used.has(target)) used.set(target, { count: 0, bulbs: new Set() });
        const entry = used.get(target);
        entry.count++;
        for (const bulb of zone.bulbs) entry.bulbs.add(bulb);
      }
      boxes.forEach((box, i) => {
        const { target, zone, detail, reason } = options[i];
        box.parentElement.hidden = !box.checked && !zone.favourite && !!dialog.querySelector("[data-stars]:checked");
        const other = used.get(target);
        const status = reason || (!box.checked && other && zone.bulbs.some(n => other.bulbs.has(n)) ? "Overlaps another pick" : "");
        box.disabled = !!status;
        box.parentElement.querySelector("small").textContent = status || detail;
      });
      add.disabled = !picks.length;
      add.textContent = picks.length ? `Add (${picks.length})` : "Add";
    };
    dialog.addEventListener("change", update);
    dialog.querySelector("button").onclick = () => dialog.close();
    add.onclick = () => {
      const picks = selected();
      const additions = picks.map(({target,zone,link}) => group.animation ?
        {...target,zone:link.key,bulbs:[...link.native.bulbs]} : {...target,bulbs:[...zone.bulbs]});
      this.assign(group,additions,replace ? current : null,
        picks.map(p => p.zone.name).join(", "),dialog,picks.map(p => p.zone));
    };
    this.main.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    update();
    dialog.showModal();
  }

  favouriteKey(color) {
    return Object.keys(this.data.favourites ?? {}).find((key) => this.data.favourites[key].color === color);
  }

  paletteTitle(color) {
    return presets.find(([,word]) => color === word)?.[0] ?? rgb(color).toUpperCase();
  }

  colourFields(label, color, update, key = "background", group = this.item.groups[this.selected]) {
    const slot = Number.isInteger(key);
    const level = colourLevel(group, key);
    const open = this.openColour?.group === group && String(this.openColour.key) === String(key);
    const control = (title, action, symbol, value = key, disabled = false) =>
      `<button type="button" data-action="${action}" data-arg="${value}" title="${title}" aria-label="${title}"
        ${disabled ? "disabled" : ""}>${icon(symbol)}</button>`;
    const row = `<div class="palette-row" data-word="${key}" ${slot ? `data-slot="${key}"` : ""}>
      ${slot ? `<button type="button" class="handle" aria-label="Reorder colour ${key+1}" data-action="openColor"
        data-arg="${key}" title="Drag to reorder">${icon("grab")}</button>` : ""}
      <button type="button" class="palette-edit" data-action="openColor" data-arg="${key}"
        aria-expanded="${open}" aria-label="Edit ${label.toLowerCase()}">
        <i style="background:${rgb(color)}"></i><strong>${slot ? escape(this.paletteTitle(color)) : label}</strong>
        <output>${percent(level)}</output>${icon("pencil")}</button>
      ${slot ? control("Duplicate colour " + (key+1),"copyColor","copy",key,group.colors.length >= 20) +
        control("Remove colour " + (key+1),"removeColor","remove",key,group.colors.length === 1) : ""}
    </div>`;
    if (!open) return row;
    const saved = Object.values(this.data.favourites ?? {}).map(({color},i) => [`Favourite ${i+1}`, color]);
    const swatches = [...saved, ...presets].map(([name, value], i) =>
      `<button type="button" data-action="swatch" data-arg="${key}/${value}"
        class="${saved.length && i === saved.length ? "saved" : ""}" aria-label="${name}" title="${name}">
        <span style="background:${rgb(value)}"></span></button>`).join("");
    const channel = (name, shift) => this.field(name, (color >>> shift) & 255, (v,input) => {
      if (!input.validity.valid) throw Error("Use 0–255.");
      color = ((color & ~(255 << shift)) | (v << shift)) >>> 0;
      update(color);
      this.main.querySelector(".palette-editor input[type=color]").value = rgb(color & 0xffffff);
    }, "number");
    const white = key === "rocket" ? "Rocket white" : key === "background" ? "Background white" : "White";
    return row + `<div class="palette-editor" role="group" aria-label="${label} options">
      <div class="swatch">
      ${this.field(label, rgb(color & 0xffffff), hex => {
        color = pack(hex, color >>> 24);
        update(color);
        this.main.querySelectorAll(".channels input").forEach((el,i) => {el.value = (color >>> (8*i)) & 255;});
      }, "color")}
      ${this.brightness("Colour brightness", level, v => setColourLevel(group,key,v))}</div>
      <div class="colour-strip" data-colour="${key}">
        <button type="button" data-action="favourite" data-arg="${key}"></button>${swatches}
      </div>
      <details><summary>Advanced</summary><div class="channels">
        ${channel("Red",0)}${channel("Green",8)}${channel("Blue",16)}${channel(white,24)}
      </div></details>
      <div class="actions">
      ${slot ? control("Move colour up","moveColor","up",key+"/"+(key-1),key===0) +
        control("Move colour down","moveColor","down",key+"/"+(key+1),key===group.colors.length-1) : ""}
      ${button("Done","openColor",key)}</div></div>`;
  }

  tuneBulb(group, target, initial) {
    const device = this.data.controllers[target.controller];
    if (group.animation || !device || !same(target.counts, device.counts)) return;
    const total = sum(target.counts);
    if (!total) return;
    const hidden = hiddenBulbs(this.groupRuns(target));
    const occupied = new Set(this.item.groups.flatMap(parts)
      .filter((t) => t !== target && t.controller === target.controller).flatMap((t) => t.bulbs));
    // Stage edits until Done. Re-checking a bulb keeps its place in a reversed or mirrored palette.
    const order = new Set(target.bulbs);
    const included = new Set(target.bulbs);
    const levels = { ...target.bulb_levels };
    const pageSize = 20;
    let bulb = initial ?? target.bulbs[0] ?? 1;
    const dialog = document.createElement("dialog");
    dialog.className = "bulb-dialog";
    dialog.setAttribute("aria-label", "Individual bulbs");
    dialog.innerHTML = `<h2>${escape(device.name)}</h2>
      <div class="bulb-page">
        <button aria-label="Previous bulbs">‹</button>
        <label>Bulb<input type="number" required min="1" max="${total}" inputmode="numeric"></label>
        <button aria-label="Next bulbs">›</button>
      </div>
      <div class="bulb-grid"></div><div role="alert"></div>
      <label class="check"><input type="checkbox"><span></span></label>
      <div class="adjust">
        <div class="percentage"><label>Brightness<input type="number" required min="0" max="100" inputmode="numeric"></label></div>
        <button>Use group level</button>
      </div>
      <div class="actions"><button>Cancel</button><button class="primary">Done</button></div>`;
    const [prev, next, reset, cancel, done] = dialog.querySelectorAll("button");
    const [jump, check, brightness] = dialog.querySelectorAll("input");
    const grid = dialog.querySelector(".bulb-grid");
    const updateLevel = () => {
      reset.disabled = levels[bulb] === undefined || !included.has(bulb);
      grid.querySelector("[aria-current]")?.toggleAttribute("data-custom", !reset.disabled);
    };
    const refresh = () => {
      const start = 1 + Math.floor((bulb - 1) / pageSize) * pageSize;
      prev.disabled = start === 1;
      next.disabled = start + pageSize > total;
      jump.value = bulb;
      grid.replaceChildren();
      for (let n = start; n < start + pageSize && n <= total; n++) {
        const cell = document.createElement("button");
        const reason = hidden.has(n) ? "Hidden" : occupied.has(n) ? "In use" : "";
        cell.textContent = n;
        cell.setAttribute("aria-label", `Bulb ${n}${reason ? ` · ${reason}` : ""}`);
        cell.setAttribute("aria-pressed", String(included.has(n)));
        if (n === bulb) cell.setAttribute("aria-current", "true");
        cell.toggleAttribute("data-custom", included.has(n) && levels[n] !== undefined);
        cell.disabled = hidden.has(n) && !included.has(n);
        cell.onclick = () => select(n);
        grid.append(cell);
      }
      check.checked = included.has(bulb);
      check.disabled = !check.checked && hidden.has(bulb);
      const owner = occupied.has(bulb) && overlaps(this.item.groups, {controller:target.controller,bulbs:[bulb]}, target)[0];
      check.nextElementSibling.textContent = check.disabled ? "Hidden" :
        owner ? `Move from ${groupTitle(owner.group,owner.index)}` : "Include bulb";
      brightness.disabled = !check.checked || check.disabled;
      brightness.value = asPercent(levels[bulb] ?? group.level);
      updateLevel();
    };
    const select = (n) => {
      if (!brightness.reportValidity()) {
        jump.value = bulb;
        return;
      }
      bulb = n;
      refresh();
      grid.querySelector("[aria-current]")?.focus({ preventScroll: true });
    };
    prev.onclick = () => select(Math.max(1, bulb - pageSize));
    next.onclick = () => select(Math.min(total, bulb + pageSize));
    jump.oninput = () => {
      if (jump.validity.valid && brightness.validity.valid) {
        bulb = jump.valueAsNumber;
        refresh();
      }
    };
    jump.onkeydown = (e) => {
      if (e.key === "Enter" && jump.reportValidity()) select(jump.valueAsNumber);
    };
    check.onchange = () => {
      if (check.checked) {
        order.add(bulb);
        included.add(bulb);
      } else included.delete(bulb);
      refresh();
    };
    brightness.oninput = () => {
      if (!brightness.validity.valid) return;
      levels[bulb] = asLevel(brightness.valueAsNumber);
      updateLevel();
    };
    reset.onclick = () => {
      delete levels[bulb];
      refresh();
    };
    cancel.onclick = () => dialog.close();
    done.onclick = () => {
      if (!jump.reportValidity() || !brightness.reportValidity()) return;
      const ids = [...order].filter((n) => included.has(n));
      if (ids.some(n => occupied.has(n))) {
        const part = {...target};
        selectBulbs(part, ids, levels);
        this.assign(group,[part],target,bulbRanges(ids),dialog);
        return;
      }
      selectBulbs(target, ids, levels);
      this.levelBulb = bulb;
      this.bulbGroup = target;
      this.markEdited();
      dialog.close();
      this.render();
    };
    this.main.append(dialog);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    refresh();
    dialog.showModal();
    grid.querySelector("[aria-current]")?.focus({ preventScroll: true });
  }

  bulbControls(group) {
    const target = this.target(group);
    return `<div class="individual">
      <h3>Individual bulbs</h3>
      <div class="form">
        ${this.field("Bulb number", "", (id) => { this.levelBulb = Number(id); },
          "select", { items: [], view: true })}
        ${this.brightness("Bulb brightness", group.level, (value) => {
          target.bulb_levels ??= {};
          target.bulb_levels[this.levelBulb] = value;
        })}
      </div>
      <div class="inline"><small></small>${button("Use group level", "resetLevel")}</div>
    </div>`;
  }

  updateBulbControls(group) {
    const controls = this.main.querySelector(".individual");
    if (!controls) return;
    const select = controls.querySelector("select");
    const field = controls.querySelector("input");
    const target = this.target(group);
    const ids = target.bulbs;
    controls.hidden = field.disabled = !ids.length;
    if (!ids.length) return;
    const label = (n) => {
      const level = target.bulb_levels?.[n];
      return level === undefined ? `Bulb ${n}` : `Bulb ${n} · ${percent(level)}`;
    };
    if (this.bulbGroup !== target || !ids.includes(this.levelBulb)) this.levelBulb = ids[0];
    this.bulbGroup = target;
    if (this.displayedBulbs !== ids || !select.length) {
      select.innerHTML = ids.map((n) => `<option value="${n}">${label(n)}</option>`).join("");
      this.displayedBulbs = ids;
    }
    const n = this.levelBulb;
    const level = target.bulb_levels?.[n];
    select.value = String(n);
    select.selectedOptions[0].textContent = label(n);
    if (field.dataset.bulb !== select.value) {
      field.dataset.bulb = select.value;
      field.setCustomValidity("");
      field.value = asPercent(level ?? group.level);
    } else if (field !== this.root.activeElement && field.validity.valid) {
      field.value = asPercent(level ?? group.level);
    }
    controls.querySelector("small").textContent = level === undefined
      ? `Group level · ${percent(group.level)}` : `Custom · ${percent(level)}`;
    controls.querySelector("button").disabled = level === undefined;
  }

  effectsFor(mode) {
    return this.data.effects.filter((effect) => modeOf(effect) === mode);
  }

  nativeSettings(group) {
    if (!effectDefaults[group.animation]) return "";
    const settings = group.effect_settings;
    const toggle = this.field("Custom settings", !!settings, (enabled, input) => {
      input.checked = !!settings;
      this.act("effectSettings", enabled);
    }, "checkbox", { view: true });
    if (!settings) return toggle;
    if (group.animation === "tremor")
      return toggle + this.bind(settings, "intensity", "Intensity (%)", "number", { max: 100 });
    return toggle + `<div class="form">
      ${this.bind(settings, "count", "Firework count", "number", { min: 1 })}
      ${this.bind(settings, "travel", "Rocket travel (%)", "number", { max: 100 })}</div>
      ${this.colourFields("Rocket colour", settings.rocket_color, (v) => { settings.rocket_color = v; }, "rocket")}`;
  }

  animationControls(group, issue) {
    const mode = modeOf(group.animation);
    const choices = ["Static", "Stationary", "Moving"].map((name) =>
      name === "Static" || (!issue && this.effectsFor(name).length)
        ? button(name, "mode", name, "", name === mode)
        : `<button type="button" disabled>${name}</button>`
    ).join("");
    const modes = `<div class="modes" role="group" aria-label="Animation type">${choices}</div>`;
    const help = issue ? hint(issue) : "";
    const settings = group.animation ? `
      ${this.field("Effect", group.animation, (v) => this.act("effect", v), "select", {
        actionPicker: true, view: true,
        items: this.effectsFor(mode).map((e) => [e, effectName(e)]),
      })}
      ${hasMotion(group) ? this.bind(group, "speed", "Speed", "number") : ""}
      ${this.bind(group, "reverse", "Reverse direction", "checkbox")}
      ${group.animation === "motionless" ? hint("Fixed palette in native zone order.") :
        this.colourFields("Background", group.background ?? 0, (v) => { group.background = v; })}
      ${this.nativeSettings(group)}
      ${group.animation === "motionless" ? "" : hint("Background behaviour depends on the effect.")}
      ${hint("Choose a native zone under Zones & bulbs. Up to four zones per controller can play effects.")}`
      : hint("Use Zones & bulbs for fixed colours, spacing and symmetry.");
    return this.fold("animation", "Animation", modes + help + settings);
  }

  groupRuns(group) {
    const map = this.data.maps[group.controller];
    return map && same(map.counts, group.counts) ? map.runs : [];
  }

  groupZones(group) {
    const map = this.data.maps[group.controller];
    const d = this.data.controllers[group.controller];
    if (!map || !same(map.counts, d?.counts) || !same(map.counts, group.counts)) return [];
    const hidden = hiddenBulbs(map.runs);
    return (map.show_zones ?? []).filter((zone) => !zone.bulbs.some((n) => hidden.has(n))).sort(compareZones);
  }

  currentZone(group) {
    const zones = this.groupZones(group);
    const native = this.data.controllers[group.controller]?.native ?? {};
    const selection = group.zone ? { ...group, animation: true } : group;
    const preferred = this.zoneChoices.get(group);
    if (preferred && zones.includes(preferred) && zoneForGroup([preferred], selection, native)) return preferred;
    return zoneForGroup(zones, selection, native);
  }

  useShowZone(group, index) {
    const target = this.target(group);
    const item = this.groupZones(target)[index];
    const d = this.data.controllers[target.controller];
    const link = zoneLink(item, d.native ?? {});
    const issue = effectIssue(d);
    if (group.animation && issue) throw Error(issue);
    if (group.animation && !link.key)
      throw Error("Choose Static or link this Show Zone to a supported app zone in Setup.");
    const part = {...target};
    if (group.animation) Object.assign(part,{zone:link.key,bulbs:[...link.native.bulbs]});
    else selectBulbs(part,[...item.bulbs]);
    this.assign(group,[part],target,item.name,null,[item]);
  }

  nativeSelection(target, multiple) {
    const d = this.data.controllers[target.controller];
    const native = visibleNative(d, this.groupRuns(target));
    const issue = effectIssue(d);
    if (issue) throw Error(issue);
    if (!Object.keys(native).length)
      throw Error("Each selection needs a supported native zone.");
    const item = this.currentZone(target);
    const link = item && zoneLink(item, native);
    if (!item && this.groupZones(target).some((zone) => same(zone.bulbs, target.bulbs)))
      throw Error("Several Show Zones use those bulbs. Choose one under Zones & bulbs before using effects.");
    if (item && !link.key)
      throw Error("This Show Zone needs a matching Gemstone zone. Check Setup → Show Zones before using effects.");
    const previous = this.modeMemory.get(target)?.zone;
    const match = Object.keys(native).find((key) => same(native[key].bulbs, target.bulbs));
    const zone = link?.key ?? match ?? (!multiple && (native[previous] ? previous : Object.keys(native)[0]));
    if (!zone) throw Error("Choose an exact native zone for each selection before using effects.");
    return { zone, bulbs: [...native[zone].bulbs] };
  }

  changeMode(group, mode) {
    const memory = this.modeMemory.get(group) ?? {};
    this.modeMemory.set(group, memory);
    if (group.animation) memory[modeOf(group.animation)] = group.animation;
    if (mode === "Static") {
      for (const target of group.targets) {
        const item = this.currentZone(target);
        const saved = this.modeMemory.get(target)?.static;
        this.modeMemory.set(target, { zone: target.zone });
        delete target.zone;
        if (saved) Object.assign(target, saved);
        else if (item) target.bulbs = [...item.bulbs];
      }
      if (memory.mirror) group.mirror_colors = true;
      delete group.animation;
      delete group.effect_settings;
      delete group.rocket_level;
      return;
    }
    if (!group.animation) {
      // Resolve every destination before changing any part of the group.
      const zones = group.targets.map((t) => this.nativeSelection(t, group.targets.length > 1));
      const animated = this.item.groups.filter((g) => g.animation).flatMap(parts);
      group.targets.forEach((t, i) => {
        this.checkConflict(t, zones[i].bulbs);
        const onDevice = (part) => part.controller === t.controller;
        if (animated.filter(onDevice).length + group.targets.filter(onDevice).length > 4)
          throw Error("Use at most four animated zones on each controller.");
      });
      memory.mirror = group.mirror_colors;
      delete group.mirror_colors;
      group.targets.forEach((target, index) => {
        const saved = { bulbs: target.bulbs };
        if (target.bulb_levels) saved.bulb_levels = target.bulb_levels;
        this.modeMemory.set(target, { static: saved });
        delete target.bulb_levels;
        Object.assign(target, zones[index]);
      });
    }
    const effects = this.effectsFor(mode);
    const preferred = memory[mode] ?? (mode === "Stationary" ? "pulse" : "wave");
    group.animation = effects.includes(preferred) ? preferred : effects[0];
    delete group.effect_settings;
    delete group.rocket_level;
  }

  groupControls(group) {
    const target = this.target(group);
    const d = this.data.controllers[target.controller];
    const count = sum(d?.counts ?? []);
    const map = this.data.maps[target.controller];
    const runs = map && same(map.counts, d?.counts) ? map.runs : [];
    const allowed = visibleNative(d, runs);
    const native = Object.entries(allowed);
    const hidden = hiddenBulbs(runs);
    const issue = effectIssue(d) || (native.length ? "" : "Native effects need an app zone.");
    const animated = !!group.animation;
    const picker = this.devicePicker(target.controller, (key) => this.act("groupDevice", key));
    const hasZones = this.availableZones().length > 0;
    const choices = actions(button("+ Selection", "addTarget"),
      group.targets.length > 1 ? button("Remove selection", "removeTarget", "", "remove") : "");
    const remove = actions(button("Duplicate group", "duplicateGroup", this.selected),
      button("Remove group", "removeGroup", "", "remove"));
    if (!count || !same(target.counts, d?.counts))
      return choices + picker + hint("Controller or outputs changed. Remove this group or choose a new controller.") + remove;
    const palette = group.colors.map((color, i) =>
      this.colourFields(`Colour ${i + 1}`, color, v => { group.colors[i] = v; }, i)
    ).join("");
    const colours = this.fold("colours", "Colours &amp; brightness", `
      ${this.brightness("Relative brightness", group.level, (level) => { group.level = level; })}
      ${palette}${group.colors.length < 20 ? button("+ Colour", "addColor") : ""}
      ${animated ? "" :
        this.bind(group, "mirror_colors", "Mirror colours from both ends", "checkbox") + this.bulbControls(group)}`);
    const animation = this.animationControls(group, issue);
    const zones = this.groupZones(target);
    const zonePicker = zones.length ? `<div data-show-zone>${this.field("Show Zone", "", (v) => {
      if (v) this.act("useShowZone", v);
    }, "select", {
      items: [["", "Choose a Show Zone…"], ...zones.map((item, i) => {
        const link = zoneLink(item, d.native ?? {});
        return [String(i), `${zoneTitle(item)} · ${link.status} · ${bulbCount(item.bulbs.length)}`];
      })],
      actionPicker: true, view: true,
    })}</div>` : "";
    let editingLevels;
    const selection = animated
      ? this.field("Native zone", target.zone ?? "", (id) => id && this.act("zone", id), "select", {
          actionPicker: true, view: true,
          items: [
            ...(!target.zone ? [["", "Choose a native zone…"]] : !allowed[target.zone] ? [[target.zone, "Missing zone · choose a replacement"]] : []),
            ...native.map(([key, z]) => [key, z.name]),
          ],
        })
      : `${runs.some((r) => !r.hidden) ? this.field("Track section", "", (v) => {
          if (v) this.act("fromRun", v);
        }, "select", {
          actionPicker: true,
          items: [["", "Choose a section…"], ...runs.flatMap((r, i) => r.hidden ? [] : [[i, runName(r, i)]])],
          view: true,
        }) : ""}
        ${native.length ? this.field("Copy bulbs from zone", "", (id) => {
          if (id) this.act("fromZone", id);
        }, "select", {
          actionPicker: true,
          items: [["", "Select a zone…"], ...native.map(([key, z]) => [key, z.name])],
          view: true,
        }) : ""}
        ${this.patternControls(target, runs)}
        ${this.field("Bulbs, for example 1–5, 8, 12", target.bulbs.join(", "), (v, input) => {
          // Keep levels through intermediate keystrokes while replacing a range.
          if (!editingLevels && target.bulb_levels) {
            editingLevels = target.bulb_levels;
            input.addEventListener("change", () => { editingLevels = null; }, { once: true });
          }
          const conflict = this.main.querySelector(".manual-transfer");
          conflict.hidden = true;
          this.pendingBulbs = null;
          const ids = checkVisible(numbers(v, count), runs);
          try {
            this.checkConflict(target, ids);
          } catch (error) {
            this.pendingBulbs = {target,ids,levels:editingLevels};
            conflict.hidden = false;
            conflict.querySelector("small").textContent = error.message;
            throw error;
          }
          selectBulbs(target, ids, editingLevels);
        }, "text", { length: 400000 })}
        <div class="manual-transfer" hidden><small></small>
          ${actions(button("Review transfer","reviewBulbs"),button("Reset","resetBulbs"))}</div>`;
    const tools = `<div class="selection-switch">${this.selectionSwitcher(group)}</div>` + picker + zonePicker +
      (hidden.size ? hint(`Hidden bulbs · ${bulbRanges([...hidden].sort((a, b) => a - b))}`) : "") +
      selection + choices;
    const visual = !animated && runs.some(r => r.side && !r.hidden)
      ? button("Select by elevation", "visualBulbs") : "";
    const targets = this.fold("bulbs", "Zones &amp; bulbs", this.memberRows(group) + visual + (hasZones
      ? actions(button(bulbTotal(group) ? "+ Show Zones" : "Choose Show Zones", "chooseZones", "", "primary")) +
        `<details class="selection-tools" ${this.selectionOpen ? "open" : ""}><summary>Edit selection</summary>${tools}</details>`
      : tools) + remove);
    return colours + animation + targets;
  }

  scopeName(group,i) {
    const name = groupName(group,i);
    const label = this.item.groups.some((g,n) => g !== group && groupName(g,n) === name) ? groupTitle(group,i) : name;
    return label + " · " + (group.animation ? effectName(group.animation) : "Static");
  }

  scopePicker(zones) {
    const mapping = this.page === "Setup";
    const selected = zones ? this.zoneIndex : this.selected;
    const order = zones?.map((_, i) => i).sort((a, b) => compareZones(zones[a], zones[b]));
    const labels = zones ? order.map(i => zoneTitle(zones[i]))
      : mapping ? this.layout.runs.map(runName) : ["Full show", ...this.item.groups.map((g,i) => this.scopeName(g,i))];
    const first = mapping ? 0 : -1; // Full show precedes group zero.
    const indexAt = i => zones ? order[i] : i + first;
    const kind = zones ? "Show Zone" : mapping ? "section" : "group";
    const step = (direction, delta) => {
      const position = ((zones ? order.indexOf(selected) : selected - first) + delta + labels.length) % labels.length;
      const label = direction === "previous" ? "Previous" : "Next";
      return `<button type="button" data-action="${zones ? "pickZone" : "scope"}" data-arg="${indexAt(position)}"
        aria-label="${label} ${kind}" title="${escape(labels[position])}" ${labels.length > 1 ? "" : "disabled"}>
        ${icon(direction)}</button>`;
    };
    return `<div class="scope-bar" role="group" aria-label="${zones ? "Show Zones" : mapping ? "Map runs" : "Show designer"}">
      ${step("previous", -1)}
      <div class="scope-menu">
        <select id="${zones ? "zone" : mapping ? "run" : "show"}-scope" aria-label="${zones ? "Show Zone" : mapping ? "Mapped section" : "Show or group"}">
          ${labels.map((label, i) => `<option value="${indexAt(i)}" ${indexAt(i) === selected ? "selected" : ""}>${escape(label)}</option>`).join("")}
        </select>${mapping ? '<span class="run-label" aria-hidden="true"></span>' : ""}${icon("chevron")}
      </div>
      ${step("next", 1)}
    </div>`;
  }

  showControls(show) {
    const groups = show.groups.map((group, i) => {
      const membership = this.membership(group);
      const colours = group.colors.slice(0, 3).map((c,i) => `<i style="background:${rgb(colourWord(c,colourLevel(group,i)))}"></i>`).join("");
      return `<div class="group-row"><button type="button" class="group-link" data-action="membership" data-arg="${i}">
        <span class="group-colours" aria-hidden="true">${colours}</span>
        <span><strong>${escape(groupName(group, i))}</strong><small>${escape(membership)}</small></span>
        ${icon("next")}</button>
        ${duplicateButton(`Duplicate ${groupName(group, i)}`, "duplicateGroup", i)}</div>`;
    }).join("");
    return `<div class="show-settings">
      <div class="form">${this.bind(show, "name", "Show name")}
        ${this.brightness("Master brightness", show.brightness, (level) => { show.brightness = level; })}</div>
      ${this.data.categories?.length ? this.field("Show category", show.category ?? "", value => {
        if (value) show.category = value;
        else delete show.category;
      }, "select", {items: [["", "Uncategorised"], ...this.data.categories.map(c => [c.id,c.name])]}) : ""}
      ${this.integration(show)}
      </div>
      <div class="groups-heading"><h2>Groups</h2>${button("+ Group", "addGroup", "", "primary")}</div>
      ${groups ? `<div class="group-list">${groups}</div>` : hint("Add a group to choose a controller and bulbs or a native zone.")}`;
  }

  editor() {
    if (this.previewOnly)
      return `<div class="designer-head"><div id="preview" role="region" aria-label="Show preview"></div></div>`;
    const show = this.item, group = show.groups[this.selected];
    this.renderedGroup = group;
    if (group) this.expanded = this.groupFolds.get(group) ?? new Set(bulbTotal(group) ? [] : ["bulbs"]);
    const settings = group
      ? this.bind(group, "name", "Group name", "text", { placeholder: `Group ${this.selected + 1}` }) +
        this.groupControls(group)
      : this.showControls(show);
    return `<div class="editor-actions">${this.data.schedules[this.originSchedule]
      ? button("Cancel","schedules",this.originSchedule) : button("Cancel","nav","Shows")}
      ${this.saveButton("Save draft","drafts")}${this.saveButton("Share show","shows")}</div>
      <div class="designer-head">
      ${this.scopePicker()}
      <div id="preview" role="region" aria-label="Show preview"></div>
      </div>${settings}`;
  }

  leave() {
    return !this.dirty || window.confirm("Discard unsaved changes?");
  }

  go(page) {
    this.previewSchedule = this.originSchedule = "";
    this.integrationOpen = false;
    this.memberCategory = "";
    this.previewOnly = null;
    this.profileSchedule = this.pendingProfiles = null;
    this.page = page;
    this.editingStages = false;
    this.helpOpen = false;
    this.help.replaceChildren();
    this.previewToken = null;
    this.edited = 0;
    stopPainting(this.camera);
    this.closeCinema();
    this.camera = { full: false, angle: 32, zoom: 1, start: performance.now() };
    this.groupFolds = new WeakMap();
    this.renderedGroup = null;
    this.targetIndex = new WeakMap();
    this.selectionOpen = false;
    this.modeMemory = new WeakMap();
    this.zoneChoices = new WeakMap();
    this.bulbGroup = null;
    this.displayedBulbs = null;
    this.dirty = false;
    this.selected = page === "Editor" ? -1 : 0;
    this.item = null;
    this.saved = {};
    this.original = this.draftVersion = undefined;
    this.openColour = this.undoMembership = this.pendingBulbs = null;
    this.pattern = this.mirror = null;
    if (page === "Setup") this.openMap(this.data.controllers[this.device] ? this.device : Object.keys(this.data.controllers)[0]);
    this.root.host.scrollTop = 0;
  }

  closeCinema() {
    if (this.root.fullscreenElement?.id === "preview") document.exitFullscreen().catch(() => {});
  }

  async command(payload) {
    this.busy = true;
    this.main.inert = true;
    const saving = payload.op === "save" && this.main.querySelector(".commit[data-arg='" +
      (["attributes", "categories", "buildings"].includes(payload.section) ? "row" : payload.section) + "']");
    if (saving) {
      saving.setAttribute("aria-busy","true");
      saving.disabled = true;
      saving.querySelector("svg").outerHTML = icon("refresh");
    }
    const dock = this.main.querySelector("#preview");
    const pending = { stop: this.data.session?.power_off ? "Turning off…" : "Restoring playback…",
      preview: "Applying whole show…" }[payload.op];
    if (dock && pending) {
      dock.setAttribute("aria-busy", "true");
      dock.dataset.pending = pending;
    }
    try {
      const result = await this.request(payload);
      if (payload.op === "preview") this.previewToken = result.session?.token;
      if (["save", "delete", "load"].includes(payload.op)) this.data = result;
      else {
        // A zone check must not replace unsaved map edits or adopt another tab's revision.
        if (payload.op === "check_zones") this.data.controllers = result.controllers;
        this.data.session = result.session;
        this.data.notice = result.notice;
      }
      this.updateBanner();
      if (result.notice) this.message(result.notice);
      return result;
    } catch (error) {
      if (payload.op !== "load") {
        try {
          this.data.session = (await this.request({ op: "load" })).session;
          this.updateBanner();
        } catch {
          /* Preserve the last known session until reconnect. */
        }
      }
      throw error;
    } finally {
      if (saving) {
        saving.removeAttribute("aria-busy");
        saving.querySelector("svg").outerHTML = icon(saving.dataset.arg === "shows" ? "share" : "save");
        this.updateSaves();
      }
      dock?.removeAttribute("aria-busy");
      dock?.removeAttribute("data-pending");
      this.main.inert = false;
      this.busy = false;
    }
  }

  async shareChoice(value) {
    const existing = this.saved.shows;
    const fromDraft = !existing && this.saved.drafts;
    // Older drafts have no link to a shared show. Never infer replacement
    // from a name alone. Offer it only for a single, explicit match.
    const matches = fromDraft ? Object.keys(this.data.shows).filter(key =>
      this.data.shows[key].name.trim() === value.name.trim()) : [];
    const key = existing || (matches.length === 1 ? matches[0] : null);
    if (!key) return {key:id()};
    const session = this.data.session;
    const playing = session?.show_id === key && !session.restoring && !session.override;
    const restart = playing && session.restart_id;
    if (!fromDraft && !playing)
      return window.confirm("Replace this shared show in every schedule?") ? {key} : null;

    const dialog = document.createElement("dialog");
    dialog.className = "bulb-dialog save-show";
    dialog.setAttribute("aria-labelledby","save-show-title");
    let detail = "";
    if (restart && session.due) {
      const time = new Date(session.due * 1000).toLocaleTimeString(undefined, {
        hour:"numeric", minute:"2-digit", timeZone:this.root.host._hass?.config?.time_zone,
      });
      detail = `The next show starts at ${escape(time)} either way.`;
    } else if (restart && session.everyday) {
      detail = "Restart keeps the current stage.";
    }
    const save = playing ? "Save only" : "Update shared show";
    dialog.innerHTML = `<h2 id="save-show-title">Update “${escape(this.data.shows[key].name)}”?</h2>
      <p>${fromDraft ? "Updating replaces the shared show in every schedule. " : ""}${playing ? "Save only leaves the lights unchanged. " : ""}${detail}</p>
      <form method="dialog">
        <button value="save" class="primary">${save}</button>
        ${restart ? '<button value="restart">Save &amp; restart</button>' : ""}
        ${fromDraft ? '<button value="copy">Create separate copy</button>' : ""}
        <button value="cancel">Cancel</button>
      </form>`;
    this.main.append(dialog);
    const choice = await new Promise(resolve => {
      dialog.onclose = () => resolve(dialog.returnValue);
      dialog.showModal();
    });
    dialog.remove();
    if (choice === "copy") return {key:id()};
    if (choice === "restart" && restart) return {key,restart_id:restart};
    return choice === "save" ? {key} : null;
  }

  async act(action, arg, source) {
    if (this.busy) return;
    const session = this.data?.session;
    const group = this.item?.groups?.[this.selected];
    const target = group && this.target(group);
    const run = this.layout?.runs[this.selected];
    const other = ["shrink", "pause", "cancelRow", "unmapped", "stop", "extend", "sync", "nav", "refresh", "removeGroup", "removeRun", "removeShowZone", "view", "camera", "removeProfile", "power"];
    if (!other.includes(action) && !["reviewBulbs","resetBulbs"].includes(action)) {
      const invalid = this.main.querySelector(":invalid");
      if (invalid) {
        for (let el = invalid.closest("details"); el; el = el.parentElement.closest("details")) el.open = true;
        invalid.reportValidity();
        return;
      }
    }
    if (action !== "sync") this.message();
    try {
      if (this.page === "Editor" && ["save", "preview"].includes(action) && !this.item.name.trim()) {
        this.closeCinema();
        this.camera.expanded = false;
        this.selected = -1;
        this.render();
        this.main.querySelector(".show-settings input").focus();
        throw Error("Name the show before saving or previewing live.");
      }
      if (this.page === "Editor" && ["save", "preview"].includes(action))
        for (const t of this.item.groups.flatMap(parts)) checkVisible(t.bulbs, this.groupRuns(t));
      switch (action) {
        case "pause":
          if (this.camera.paused) {
            this.camera.start += performance.now() - this.camera.paused;
            this.camera.paused = null;
          } else this.camera.paused = performance.now();
          this.paintDock();
          return;
        case "expand":
        case "shrink": {
          const dock = this.main.querySelector("#preview");
          this.camera.expanded = action === "expand";
          if (this.camera.expanded) dock.requestFullscreen?.().catch(() => {});
          else this.closeCinema();
          this.renderDock(session);
          return;
        }
        case "view":
          this.camera.full = arg === "full";
          this.renderDock(session);
          return;
        case "camera":
          if (arg === "left" || arg === "right") this.camera.angle += arg === "left" ? -15 : 15;
          else if (arg === "reset") Object.assign(this.camera, {angle: 32, zoom: 1, panX: 0, panY: 0});
          else this.camera.zoom = Math.min(20, Math.max(.5, this.camera.zoom * (arg === "in" ? 1.25 : .8)));
          this.paintDock();
          return;
        case "power":
          await this.command(session ? {op:"light_off", token:session.token} : {op:"light_on", revision:this.data.revision});
          return;
        case "editRow":
        case "removeRow": {
          this.original = undefined;
          this.customAngle = false;
          this.row = Number(arg);
          if (this.page === "Buildings" && action === "removeRow" &&
              this.setupItems().some(b => b.relative === this.setupItems()[this.row].id))
            throw Error("Move dependent buildings to another reference first.");
          this.removing = action === "removeRow";
          this.replacement = "";
          this.item = structuredClone(this.setupItems()[this.row]) ?? (this.page === "Attributes"
            ? {name: "", key: "", type: "boolean"} : this.page === "Buildings"
            ? {id: id(), name: "", controllers: [], side: "Rear", align: "centre", unit: "ft",
              gap: 0, offset: 0, rotation: 0, ground: 0, spacing: 9}
            : {id: id(), name: ""});
          break;
        }
        case "cancelRow":
          if (!this.leave()) return;
          this.item = null;
          this.dirty = false;
          break;
        case "promote":
        case "saveRow": {
          const list = [...this.setupItems()];
          if (action === "promote") list.splice(Number(arg) - 1, 0, ...list.splice(Number(arg), 1));
          else if (this.removing) list.splice(this.row, 1);
          else {
            if (!this.item.name.trim()) throw Error("Enter a name.");
            if (this.page === "Attributes" && !/^[a-z][a-z0-9_]{0,47}$/.test(this.item.key))
              throw Error("Use a lowercase HA key starting with a letter. Digits and underscores are allowed.");
            if (this.page === "Buildings" && !this.item.controllers.length) throw Error("Choose a controller.");
            list[this.row] = this.item;
          }
          await this.saveRows(list);
          break;
        }
        case "editProfiles":
          this.profileSchedule=this.item;
          this.item=this.item.lighting;
          this.page="Profiles";
          this.selected=0;
          break;
        case "editStages":
          this.editingStages = true;
          break;
        case "closeStages":
          if (this.item.stages.some(s => !s.name.trim())) throw Error("Name each stage.");
          this.editingStages = false;
          break;
        case "addStage": {
          const {stages, profiles} = this.item;
          const key = "stage_" + id().slice(0, 16);
          const last = stages.at(-1).id;
          let number = stages.length + 1;
          while (stages.some(s => s.name.trim().toLowerCase() === "stage " + number)) number++;
          stages.push({id:key, name:"Stage " + number});
          for (const p of profiles) p.stages[key] = {...p.stages[last]};
          this.markEdited();
          this.render();
          const input = this.main.querySelector(".stage-item:last-of-type input");
          input.focus();
          input.select();
          return;
        }
        case "stageUp":
        case "stageDown": {
          const stages = this.item.stages;
          const from = Number(arg);
          const to = from + (action === "stageUp" ? -1 : 1);
          if (!stages[to]) return;
          [stages[from], stages[to]] = [stages[to], stages[from]];
          this.markEdited();
          break;
        }
        case "removeStage": {
          const {stages, profiles} = this.item;
          if (stages.length === 1 || !window.confirm(`Remove “${stages[arg].name}” from all profiles?`)) return;
          const [removed] = stages.splice(Number(arg), 1);
          for (const p of profiles) delete p.stages[removed.id];
          this.markEdited();
          break;
        }
        case "addProfile": {
          const show = Object.keys(this.data.shows)[0];
          const profiles = this.item.profiles;
          if (profiles.length >= 64) throw Error("Use up to 64 profiles per schedule.");
          this.selected = profiles.length;
          let number = profiles.length + 1;
          while (profiles.some(p => p.name === "Profile " + number)) number++;
          profiles.push({ name: "Profile " + number,
            stages: Object.fromEntries(this.item.stages.map(s => [s.id, {show}])) });
          this.markEdited();
          break;
        }
        case "removeProfile":
          if (!window.confirm("Remove this profile? The shows will stay in the library.")) return;
          this.item.profiles.splice(this.selected, 1);
          if (this.item.selected >= this.selected) this.item.selected = Math.max(0, this.item.selected - 1);
          this.selected = Math.max(0, this.selected - 1);
          this.markEdited();
          break;
        case "backToSchedule":
          this.checkProfiles();
          this.item = this.profileSchedule;
          this.profileSchedule = null;
          this.page = "Rotation";
          this.editingStages = false;
          break;
        case "play": {
          const [sectionName, key] = this.main.querySelector("#play-choice").value.split("/");
          if (!key) return;
          const current = sectionName === "current";
          const section = current ? "schedules" : sectionName;
          const [profile, stage] = this.main.querySelectorAll("[data-stage-picker] select");
          const manual = !current && section === "schedules" && this.data.selection &&
            !this.data.selection.eligible.includes(key);
          if (manual && !window.confirm("This preset is outside its dates or manual only. Play it now?")) return;
          if (profile?.value) {
            await this.command({
              op: "play_everyday", key, profile: Number(profile.value), stage: stage.value,
              confirm_manual: manual, revision: this.data.revision, ...(session ? {token: session.token} : {}),
            });
            return;
          }
          await this.command({
            op: current ? "play_current" : "play", section, key, revision: this.data.revision,
            ...(session ? {token:session.token} : {}),
            ...(manual ? { confirm_manual: true } : {}),
          });
          return;
        }
        case "sync": {
          const latest = await this.request({ op: "status" });
          if (session !== this.data?.session || this.busy) return;
          if (["Home", "Shows", "Schedules"].includes(this.page) &&
              (latest.revision !== this.data.revision || !same(latest.selection, this.data.selection) ||
               (this.page === "Home" && this.homeDate !== this.localDate()))) {
            this.accept(await this.request({ op: "load" }));
            return;
          }
          if (same(latest.session, session)) return;
          this.data.session = latest.session;
          this.updateBanner();
          if (session && !latest.session && this.page === "Home") this.message(latest.notice || "Session ended.");
          return;
        }
        case "refresh":
          if (!this.leave()) return;
          await this.command({ op: "load", refresh: true });
          this.go(this.page);
          break;
        case "nav":
          if (arg === "Help" || (this.helpOpen && arg === this.currentTab)) {
            this.toggleHelp();
            return;
          }
          if (!this.leave()) return;
          this.go(arg);
          break;
        case "controllerStatus":
          this.go("Controllers");
          break;
        case "mapZones":
          this.go("Setup");
          this.zonesOpen = true;
          break;
        case "showPreview": {
          const [section, key] = arg.split("/");
          this.go("Editor");
          this.item = editShow(this.data[section][key]);
          this.previewOnly = arg;
          this.camera.expanded = true;
          break;
        }
        case "copyId":
          try {
            await navigator.clipboard.writeText(arg);
            this.message("Automation ID copied.");
          } catch {
            window.prompt("Copy automation ID", arg);
          }
          return;
        case "collapse":
          if (!this.collapsed.delete(arg)) this.collapsed.add(arg);
          this.filterShows();
          return;
        case "clearFilters":
          this.showQuery = this.categoryFilter = this.scheduleFilter = "";
          this.render();
          this.main.querySelector("#show-search").focus();
          return;
        case "duplicateShow": {
          const [section, key] = arg.split("/");
          const copy = editShow(this.data[section][key]);
          const existing = [...Object.values(this.data.shows), ...Object.values(this.data.drafts)];
          copy.name = copyName(copy.name, existing.map((show) => show.name));
          this.go("Editor");
          this.item = copy;
          this.original = null;
          this.markEdited();
          break;
        }
        case "editMember": {
          if (!this.leave()) return;
          const origin = this.saved.schedules;
          this.go("Editor");
          this.previewSchedule = this.originSchedule = origin;
          this.saved.shows = arg;
          this.item = editShow(this.data.shows[arg]);
          break;
        }
        case "shows":
        case "drafts":
        case "schedules": {
          if (!this.leave()) return;
          this.go(action === "schedules" ? "Rotation" : "Editor");
          if (arg) {
            this.saved[action] = arg;
            this.item = action === "schedules" ? structuredClone(this.data[action][arg]) : editShow(this.data[action][arg]);
          } else if (action === "schedules") this.item = { name: "", minutes: 15, order: "random", shows: [] };
          else this.item = blankShow();
          break;
        }
        case "delete": {
          const [section, key] = arg.split("/");
          if (!window.confirm(`Delete “${this.data[section][key].name}”?`)) return;
          await this.command({ op: "delete", section, key, revision: this.data.revision });
          break;
        }
        case "save": {
          if (this.profileSchedule) this.checkProfiles();
          const value = arg === "maps" ? this.mapDocument() : this.currentDocument();
          const item = this.item;
          const revision = this.data.revision;
          const choice = arg === "shows" ? await this.shareChoice(value) :
            {key:arg === "maps" ? this.device : this.saved[arg] || id()};
          if (!choice || item !== this.item) return;
          const {key} = choice;
          if (arg==="schedules" && value.default && Object.entries(this.data.schedules).some(([k,s])=>s.default&&k!==key)
            && !window.confirm("Replace the current default schedule?")) return;
          const result = await this.command({ op:"save", section:arg, ...choice, value, revision });
          this.dirty = false;
          if (arg === "maps") {
            this.openMapAfterSave();
            this.original = undefined;
          } else if (arg === "drafts") {
            this.saved.drafts = key;
            this.draftVersion = fingerprint(this.currentDocument());
          }
          else {
            // A new show has no schedule and its name can differ from the search.
            if (arg === "shows" && !this.saved.shows) this.showQuery = this.categoryFilter = this.scheduleFilter = "";
            const origin = this.originSchedule;
            if (arg === "shows" && this.data.schedules[origin]) {
              this.go("Rotation");
              this.saved.schedules = origin;
              this.item = structuredClone(this.data.schedules[origin]);
            } else this.go(arg === "shows" ? "Shows" : "Schedules");
          }
          if (result.restart_error) {
            this.message("Show saved. Restart failed. " + result.restart_error, true);
            break;
          }
          this.message(
            {
              maps: "Map saved.",
              drafts: "Private draft saved.",
              shows: choice.restart_id ? "Show saved and restarted." : "Shared show saved.",
              schedules: "Schedule saved.",
            }[arg],
          );
          break;
        }
        case "setupView": {
          const mapping = arg === "sections" || arg === "zones";
          if (mapping && this.page === "Setup") {
            this.zonesOpen = arg === "zones";
          } else {
            if (!this.leave()) return;
            this.go(mapping ? "Setup" : arg[0].toUpperCase() + arg.slice(1));
            if (mapping) this.zonesOpen = arg === "zones";
          }
        }
          break;
        case "checkZones":
          await this.command({ op: "check_zones", key: this.device });
          this.message("Gemstone zones checked. Save the map to keep new links.");
          break;
        case "starZone": {
          const zone = this.layout.show_zones[this.zoneIndex];
          zone.favourite = !zone.favourite;
          this.markEdited();
          break;
        }
        case "pickZone":
          this.zoneIndex = Number(arg);
          break;
        case "addShowZone":
        case "suggest":
        case "suggestAll": {
          const items = this.layout.show_zones ??= [];
          const native = visibleNative(this.data.controllers[this.device], this.layout.runs);
          const additions = action === "addShowZone"
            ? [{ name: uniqueZoneName(items, "Show Zone"), bulbs: [] }]
            : suggestedZones(items, native).filter((zone) => action === "suggestAll" || zone.zone === arg);
          if (!additions.length) throw Error("This app zone is already represented. Check the Show Zone list.");
          if (items.length + additions.length > 512) throw Error("A map can have up to 512 Show Zones.");
          this.zoneIndex = items.length;
          items.push(...additions);
          this.markEdited();
          break;
        }
        case "removeShowZone": {
          const items = this.layout.show_zones;
          if (!window.confirm(`Remove “${items[this.zoneIndex].name}” from this map? Saved shows and app zones will stay unchanged.`)) return;
          items.splice(this.zoneIndex, 1);
          this.zoneIndex = Math.max(0, Math.min(this.zoneIndex, items.length - 1));
          this.markEdited();
          break;
        }
        case "linkZone":
        case "unlinkZone": {
          const item = this.layout.show_zones[this.zoneIndex];
          if (action === "linkZone") item.zone = arg;
          else delete item.zone;
          this.markEdited();
          break;
        }
        case "scope":
        case "membership": {
          this.selected = Number(arg);
          this.camera.side = null;
          if (action === "membership") {
            const target = this.item.groups[this.selected];
            const open = this.groupFolds.get(target) ?? new Set();
            open.add("bulbs");
            this.groupFolds.set(target, open);
          }
          break;
        }
        case "mapDevice":
          if (this.leave()) {
            const zones = this.zonesOpen;
            this.openMap(arg);
            this.zonesOpen = zones;
            this.dirty = false;
          }
          break;
        case "resetMap":
          this.layout = { counts: this.data.controllers[this.device].counts, runs: [] };
          this.zonesOpen = false;
          this.selected = 0;
          this.dirty = true;
          break;
        case "unmapped":
          this.unmapped();
          return;
        case "rename": {
          const field = this.main.querySelector("[data-description]");
          field.hidden = !field.hidden;
          this.main.querySelector(".rename").setAttribute("aria-expanded", String(!field.hidden));
          if (!field.hidden) field.querySelector("input").focus();
          return;
        }
        case "editBulbs":
        case "addRun":
          editBulbs(this, action === "addRun" ? null : run);
          return;
        case "splitRun": {
          if (!run.side) throw Error("Choose the side of the section before splitting.");
          const first = Number(this.main.querySelector("[data-split] input").value);
          this.layout.runs.splice(this.selected, 1, ...splitSection(run, first));
          this.selected++;
          arrange(this.layout.runs);
          this.markEdited();
          break;
        }
        case "measure":
          this.measurements();
          return;
        case "mirrorRun": {
          const { source, axis, centre, reverse } = this.mirror;
          Object.assign(run, reflectedRun(this.layout.runs[source], run, axis, centre, reverse));
          delete run.join;
          arrange(this.layout.runs);
          this.dirty = true;
          break;
        }
        case "removeRun":
          if (!window.confirm("Remove this section from the map?")) return;
          retarget(this.layout.runs, run.end);
          this.layout.runs.splice(this.selected, 1);
          this.selected = Math.max(0, this.selected - 1);
          arrange(this.layout.runs);
          this.markEdited();
          break;
        case "removeGroup":
          this.item.groups.splice(this.selected, 1);
          this.selected = -1;
          this.markEdited();
          break;
        case "order":
          if (arg === "random" && new Set(this.item.shows).size !== this.item.shows.length) {
            this.render();
            throw Error("Remove repeated shows before switching to random playback.");
          }
          this.item.order = arg;
          this.dirty = true;
          break;
        case "up":
        case "down": {
          const i = Number(arg);
          const j = i + (action === "up" ? -1 : 1);
          const list = this.item.shows;
          [list[i], list[j]] = [list[j], list[i]];
          this.dirty = true;
          break;
        }
        case "member":
          this.item.shows.push(arg);
          this.dirty = true;
          break;
        case "removeMember":
          this.item.shows.splice(Number(arg), 1);
          this.dirty = true;
          break;
        case "duplicateGroup":
        case "addGroup": {
          const original = action === "duplicateGroup" && this.item.groups[Number(arg)];
          const controller = original && this.target(original).controller;
          const key = this.data.controllers[controller] ? controller : Object.keys(this.data.controllers)[0];
          if (this.item.groups.flatMap(parts).length >= 128) throw Error("Selection limit reached.");
          if (!key) throw Error("Add a controller before creating a group.");
          const fresh = this.newGroup(key);
          if (original) {
            // Keep appearance only. A physical bulb cannot be assigned twice in a show.
            const { targets, ...appearance } = original;
            Object.assign(fresh, structuredClone(appearance));
            fresh.name = copyName(groupName(original, Number(arg)), this.item.groups.map(groupName));
          }
          this.selected = this.item.groups.push(fresh) - 1;
          this.markEdited();
          break;
        }
        case "undoMembership": {
          const previous = this.undoMembership;
          if (!previous) return;
          this.item.groups = previous.groups;
          this.selected = previous.selected;
          const restored = previous.groups[this.selected];
          this.targetIndex.set(restored,previous.index);
          this.groupFolds.set(restored,new Set(["bulbs"]));
          this.markEdited();
          break;
        }
        case "combine": {
          const proposal = combinations(group,this.data)[Number(arg)];
          this.assign(group,[proposal.target],null,proposal.zone.name,null,[proposal.zone]);
          return;
        }
        case "focusPart":
        case "editPart": {
          this.targetIndex.set(group,Number(arg));
          this.camera.side = null;
          this.camera.full = false;
          this.render();
          const tools = this.main.querySelector(".selection-tools");
          if (tools) tools.open = action === "editPart";
          const node = action === "editPart" ? tools || this.main.querySelector(".selection-switch") : this.main.querySelector("#preview");
          node?.scrollIntoView({block:"nearest"});
          return;
        }
        case "dropPart": {
          const index = Number(arg);
          const targets = group.targets.filter((_,i) => i !== index);
          this.undoMembership = {groups:this.item.groups,selected:this.selected,index:group.targets.indexOf(target)};
          const next = {...group,targets:targets.length ? targets : [{controller:target.controller,counts:target.counts,bulbs:[]}]};
          this.item.groups = this.item.groups.map(g => g === group ? next : g);
          this.groupFolds.set(next,new Set(["bulbs"]));
          this.markEdited(true);
          break;
        }
        case "reviewBulbs":
          if (this.pendingBulbs?.target === target) this.assignBulbs(group,target,this.pendingBulbs.ids,this.pendingBulbs.levels);
          return;
        case "resetBulbs":
          this.pendingBulbs = null;
          break;
        case "visualZone":
          selectElevation(this.main, { runs: this.layout.runs, selected: this.layout.show_zones[this.zoneIndex].bulbs,
            zones: true, save: this.updateMembers });
          return;
        case "visualBulbs": {
          const occupied = new Map();
          this.item.groups.forEach((owner,i) => {
            for (const part of owner.targets) if (part !== target && part.controller === target.controller)
              for (const n of part.bulbs) occupied.set(n,groupTitle(owner,i));
          });
          selectElevation(this.main, {runs:this.groupRuns(target), selected:target.bulbs, occupied, save:ids => {
            try { this.assignBulbs(group,target,ids); }
            catch (error) { this.message(error.message,true); }
          }});
          return;
        }
        case "tuneBulb":
          this.tuneBulb(group, target, arg);
          return;
        case "chooseZones":
          this.chooseZones(group);
          return;
        case "selectTarget":
          this.targetIndex.set(group, Number(arg));
          break;
        case "addTarget": {
          if (group.targets.some((part) => !part.bulbs.length)) throw Error("Finish the empty selection first.");
          if (this.item.groups.flatMap(parts).length >= 128) throw Error("Selection limit reached.");
          const devices = Object.keys(this.data.controllers);
          const controller = devices.find((key) => !group.targets.some((t) => t.controller === key)) ?? target.controller;
          const next = { controller, counts: this.data.controllers[controller].counts, bulbs: [] };
          this.targetIndex.set(group, group.targets.push(next) - 1);
          this.markEdited();
          break;
        }
        case "removeTarget":
          if (group.targets.length < 2) return;
          group.targets.splice(group.targets.indexOf(target), 1);
          this.targetIndex.delete(group);
          this.markEdited();
          break;
        case "pattern": {
          const {picks} = this.accentSelection();
          this.assignBulbs(group,target,arg === "add" ? [...new Set([...target.bulbs,...picks])] : picks);
          return;
        }
        case "useShowZone":
          this.useShowZone(group, Number(arg));
          this.summarize();
          return;
        case "fromZone": {
          const zone = visibleNative(this.data.controllers[target.controller], this.groupRuns(target))[arg];
          this.assignBulbs(group,target,[...zone.bulbs]);
          return;
        }
        case "fromRun":
          this.assignBulbs(group,target,bulbs(this.data.maps[target.controller].runs[Number(arg)]),target.bulb_levels,"run/"+arg);
          return;
        case "groupDevice":
          if (arg === target.controller) return;
          if (group.animation) {
            const device = this.data.controllers[arg];
            const zones = visibleNative(device, this.data.maps[arg]?.runs ?? []);
            if (effectIssue(device) || !Object.keys(zones).length) {
              this.render();
              throw Error(effectIssue(device) || "This controller has no native zones. Choose Static first or link an app zone in Setup.");
            }
            if (target.bulbs.length && !window.confirm("Keep " + effectName(group.animation) + " and choose a new zone on " + device.name + "?")) {
              this.render();
              return;
            }
          }
          Object.assign(target, {
            controller: arg,
            counts: this.data.controllers[arg].counts,
            bulbs: [],
          });
          delete target.zone;
          delete target.bulb_levels;
          this.modeMemory.delete(target);
          this.zoneChoices.delete(target);
          this.markEdited();
          break;
        case "effect":
          if (arg === group.animation) return;
          group.animation = arg;
          delete group.effect_settings;
          delete group.rocket_level;
          this.markEdited();
          break;
        case "effectSettings":
          if (arg) group.effect_settings = { ...effectDefaults[group.animation] };
          else { delete group.effect_settings; delete group.rocket_level; }
          this.markEdited();
          break;
        case "mode":
          if (modeOf(group.animation) === arg) return;
          this.changeMode(group, arg);
          this.markEdited();
          break;
        case "zone": {
          const zone = visibleNative(this.data.controllers[target.controller], this.groupRuns(target))[arg];
          this.assign(group,[{...target,zone:arg,bulbs:[...zone.bulbs]}],target,zone.name);
          return;
        }
        case "resetLevel":
          delete target.bulb_levels[this.levelBulb];
          if (!Object.keys(target.bulb_levels).length) delete target.bulb_levels;
          this.markEdited();
          break;
        case "swatch": {
          const [key, packed] = arg.split("/");
          if (key === "rocket") group.effect_settings.rocket_color = Number(packed);
          else if (key === "background") group.background = Number(packed);
          else group.colors[key] = Number(packed);
          this.markEdited();
          break;
        }
        case "favourite": {
          const color = colourValue(group, arg);
          const key = this.favouriteKey(color);
          await this.command({
            section: "favourites", revision: this.data.revision,
            ...(key ? { op: "delete", key } : { op: "save", key: id(), value: { color } }),
          });
          break;
        }
        case "openColor":
          this.openColour = this.openColour?.group === group && String(this.openColour.key) === String(arg)
            ? null : {group, key:arg};
          break;
        case "addColor":
        case "copyColor":
        case "moveColor":
        case "removeColor": {
          const [index, to] = String(arg).split("/").map(Number);
          const kind = action.slice(0,-5);
          changePalette(group, kind, index, to);
          const slot = kind === "move" ? to : kind === "copy" ? index+1 : group.colors.length-1;
          this.openColour = kind === "remove" ? null : {group,key:slot};
          this.markEdited();
          break;
        }
        case "preview": {
          if (session && (!session.mine || session.kind !== action || session.restoring ||
              session.token !== this.previewToken))
            throw Error("Stop the current session first.");
          const value = showDocument(this.item);
          this.edited = 0;
          await this.command({ op: action, value, ...(session ? { token: session.token } : {}) });
          return;
        }
        case "stop":
        case "extend":
          if (!session) return;
          if (
            action === "stop" &&
            !session.mine &&
            !window.confirm(session.power_off ? "Retry turning off the lights Studio controls?" :
              "End the active Studio session and restore its controllers?")
          )
            return;
          await this.command({ op: action, token: session.token });
          return;
        default:
          return;
      }
      this.render();
      if (action === "showPreview") this.main.querySelector("#preview").requestFullscreen?.().catch(() => {});
      if (["openColor","copyColor","moveColor","addColor"].includes(action))
        this.main.querySelector(".palette-editor")?.scrollIntoView({block:"nearest"});
      if (["scope", "pickZone", "membership", "removeGroup", "addGroup", "duplicateGroup"].includes(action)) {
        if (this.page === "Editor") {
          const host = this.root.host;
          const offset = this.main.getBoundingClientRect().top - host.getBoundingClientRect().top;
          if (offset < 0) host.scrollTop += offset;
        }
        // Focusing a native select during a tap opens the picker on mobile.
        const arrow = source?.closest(".scope-bar") && source.getAttribute("aria-label");
        if (arrow) this.main.querySelector(`.scope-bar button[aria-label="${CSS.escape(arrow)}"]`)?.focus({ preventScroll: true });
      }
    } catch (err) {
      if (action === "refresh") {
        this.root.querySelector("section").textContent =
          "Couldn’t load controllers. Check your connection and refresh.";
      }
      this.message(err.message || "Studio could not complete that action. Refresh and try again.", true);
    }
  }

  openMapAfterSave() {
    this.layout = structuredClone(this.data.maps[this.device]);
  }
}
