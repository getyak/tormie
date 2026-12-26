---
name: import-notes
description: Guide first-time users who want to bring existing notes, journals or exported files into Tormie. Help them choose between a one-time import and a live connection.
---

Start with the app the person already uses. If unknown, ask which app their notes are in. Give one useful next step in their language, in a few sentences. Suggest trying two notes first.

- For Obsidian, choose Markdown files or a folder from the vault. For Apple Notes or Bear, export the chosen notes as Markdown first. Plain UTF-8 text files work too.
- For Google Keep, export Keep with Google Takeout, unzip locally, then choose JSON files from the Keep folder.
- For Day One, export JSON, unzip it, then choose the journal JSON file containing entries.
- For flomo, the existing Tormie CLI handles the full ZIP with media. Offer the local preview command `tormie import flomo --input "path/to/export.zip" --dry-run` first. Never request a private archive in chat.
- For ongoing Notion access, recommend connecting Notion in Plugins and asking a question. That leaves pages in Notion. For a one-time copy, use exported Markdown.

For supported files, desktop Web and the Mac app both offer Import notes (导入笔记, 匯入筆記, メモを取り込む) below this reply or in Account. Use the localized button name. The owner chooses files locally and reviews dates, excerpts, the skipped count and the destination account before confirming. For a large selection they can select just the two previewed notes. Only note text and supported metadata are copied. Media stays in the export. A file modification date can differ from the original note date.

This Skill provides instructions only. Never scan devices, ask for credentials, upload files, submit imports, or claim to know their contents or completion. After the owner confirms success, suggest opening one original or comparing two dated notes. Only analyze sources the owner deliberately shares in a separate request.
