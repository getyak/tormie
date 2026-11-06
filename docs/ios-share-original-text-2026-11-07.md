# Preserve original text occurrences in iOS Share

The real mixed selection, URL and PDF flow exposed duplicated original text: one supplied selection appeared twice in the editor, durable receipt and main record. The extension had appended both the item description and every text attachment after losing their item association.

Loading now retains each item's association. A description is omitted only when a successfully loaded non-URL text provider in that same item has identical UTF-8 bytes. Every provider occurrence and every separate item remains present. Distinct whitespace, line endings and Unicode encodings remain distinct; URLs keep their separate source role. Provider failures still fail the capture; metadata is not used to acknowledge a failed attachment. Original file copying, account validation and the 20-item/25-MB bounds remain unchanged.

The assembled original, including separators and source URLs, retains the existing 256,000-byte limit. A duplicated description representation does not consume the budget twice. An explicit user edit still changes only the draft text; supplied text remains provenance. Existing captured records are not rewritten.

Host regression cases cover alias removal, intentional repeated providers/items, order, metadata/provider-only input, whitespace/CRLF, NFC/NFD, emoji, source roles, large alias inputs, exact and exceeded budgets, and saved edited-versus-supplied text. The original aggregation failed the alias case before the fix; the four capture/recording/reminder/service host programs pass after it.

Independent source review found no P0/P1. The native build and a repeat of the real mixed Share flow are still pending. Earlier PDF byte-transfer success, notification scheduling and internal TestFlight availability remain separate evidence. GET-381's original source-app and physical-device gates are not closed by these host results.
