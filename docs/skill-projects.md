# Register project Skills

In **Plugins → Skills → Explore**, click the icon, name or description to see a sample and inspect the full instructions. Samples are synthetic and are never sent to a model. **Customize** opens an editable copy. The download button installs the bundled Skill in one step, with access off. It does not fetch the linked repository or replace an existing Skill or draft.

Open **Plugins → Skills → From project** on Web or Mac and choose a local [skills.json example](examples/skills.json). The file previews locally until you close settings or load another project. Review each method, edit the draft if needed and save it to your account library. Select the saved version and review access separately to apply it to a workspace or Agent.

Each manifest contains a project name (80 UTF-8 bytes maximum) and 1–40 Skills with distinct names. The file limit is 256 KiB. A Skill contains a name (120 bytes), description (1,000 bytes), instructions (32,768 bytes) and optionally a public GitHub repository or blob URL in the source field. This reference is supplied by the project and does not verify authorship. Review the full text before saving. Previews never load code or fetch a repository.

To ship a project with the desktop client, append a validated manifest to the skillProjects array in [the registry](../apps/web/skill-projects.mjs). The shared settings renderer handles both kinds of registration. Existing copies remain pinned. For a revised method use **Edit latest version** on the saved entry and explicitly select the new version. A same-name template with different content creates a separate copy.

The six Tormie templates use independently written instructions. The linked projects describe the methods that inspired them. Audio to Action starts with a supplied transcript. Enrich Note works from supplied passages or separately authorized note tools. No method grants access or runs upstream scripts. For packages with text resources or dependencies, use **Add a shared Skill → Package & dependencies**.
