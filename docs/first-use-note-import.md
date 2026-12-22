# Bring a first pair of notes into Tormie

The desktop Web and Mac guide offers **Import notes**, a first capture and a separate Notion connection. Import remains available in Account. During onboarding the main Tormie Agent can load the bundled [import-notes Skill](../server/skills/import-notes/SKILL.md) to explain how to export from a particular app. The reply can open the local picker. The owner controls file access and confirms which records to copy.

## What a new user sees

Choose files, then look for a thought that came up twice. The preview pairs the earliest and latest selections with the most frequent shared tag. Without a repeated tag it shows the first and last by date. A single selection shows one excerpt. The preview runs locally and makes no model request.

Select just the pair to try a small import, or adjust the individual checkboxes. Check the account, dates and skipped count before saving. After saving, open an original. When both excerpts have confirmed new record IDs, a second action drafts a question with their version-one references. Sending that draft is a separate decision.

The editable question includes the two dates and the same date labels as the preview. DSH counts reasoning against the output budget. During active onboarding the main chat uses the extended default of 4096 tokens. Explicit service and model route settings still apply. Exhaustion reports an output limit, including when it occurs before the first visible word.

## Which sources fit

| Source | What to choose | What carries over |
| --- | --- | --- |
| Obsidian, [Apple Notes](https://support.apple.com/guide/notes/import-export-and-print-notes-not201900c07/mac), Bear, plain text | UTF-8 Markdown or text files, or a folder | Original text and filename. A leading YYYY-MM-DD supplies the day at local noon. Otherwise the preview labels the file modification date. |
| [Google Keep](https://obsidian.md/help/import/google-keep) | Unzip Takeout and select the Keep folder or its JSON files | Title and text or checklists, creation date and supported labels. Trashed notes are skipped. |
| [Day One](https://dayoneapp.com/guides/tips-and-tutorials/exporting-entries/) | Unzip a journal export and choose its JSON file | Dated text entries with UUIDs and supported tags. |
| Notion | Connect from the guide | Pages stay in Notion for live queries. Exported Markdown is also eligible for one-time import. |
| flomo | Use the existing CLI to preview a ZIP | The CLI supports media. The desktop text picker leaves attachments in the original export. |

[Joplin](https://joplinapp.org/help/apps/import_export/) shows why a single Markdown file and a whole directory both matter. [Obsidian Importer](https://github.com/obsidianmd/obsidian-importer) uses source-specific readers for structured formats. Tormie combines these approaches. A first import can be as small as two notes, while Keep and Day One can retain dates that would be lost in a plain-text copy.

## Recovery and limits

The client hashes the source, a source key and the imported text. The key is the filename, Keep creation timestamp in microseconds or Day One UUID. Matching keys and text collapse into one note even in different folders. Changed text makes a new copy. Paths and the export archive stay on the device. The account receives selected text, dates, tags and source metadata including the filename. Keep lists become Markdown checkboxes. Keep the export for attachments and exact archive formatting.

Imports use the [batch endpoint](api-v1.md) and pause between batches. Cancelling leaves confirmed copies in place. Retry a lost response with the same receipt, or select the same files again after closing. Hidden paths, unsupported formats, empty or invalid text and items exceeding record or transport limits are skipped. No selection is restored across accounts.
