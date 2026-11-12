# macOS record work refinement

Status: owner-requested design and implementation, based on the current Mac branch at 8535bbe. The earlier Web-only redesign was the wrong target and remains separate.

Preserve the current AppKit/WKWebView window, neutral sidebar, mounted live Markdown editor, authored recipients, direct analysis, reply language preference and record-scoped discussions. Use the Mac surface as the design baseline. Do not copy the older Web layout into it.

Strengthen secondary controls and state text while retaining brief capture feedback and the ordinary disabled Save state. Keep content at the existing shared writing scale. Save and reception choices remain explicit; no routing or permissions change.

For a processed record, show the latest relevant work for each Agent together below its original. Keep earlier-version work reachable with an explicit version label. Actual work status and the latest public activity may be shown; never invent progress. Ordinary records reserve no AI chrome. Existing authored previews still open their real discussion. Longer completed results gain an independent reader, with the frozen source and a deliberate path into the same discussion. Inspecting or reopening never starts work or creates a user message.

Validate synthetic multi-Agent work, old versions, pending/failed states, plain notes, result/source inspection, editor retention and 380×280 Quick note. Run the Mac prototype and repository suites, build and sign the native App, and verify actual WKWebView output. Keep example data and screenshots outside Git. Preserve the separately running installed App and its account unless a verified safe update is possible.
