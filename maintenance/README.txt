SITE MAINTENANCE TOOLS

Double-click a tool in this folder. Each one works on this project folder and
the GitHub repository it was cloned from (Git's "origin"), so the tools keep
working if the repository is renamed.

No tool changes the website directly. A tool that publishes something puts the
change on a new branch and opens a pull request on GitHub, with a description
of what changed, and prints its link. Review and merge the pull request on
GitHub; the website then rebuilds and checks itself. Closing a pull request
without merging discards the proposal. This keeps a record of every change.
Keep the tool's window open until it prints the pull request link or explains
what stopped it.

One tool pull request at a time: a tool stops if a pull request from these
tools is still open, so that two cannot change the same files. Merge or close
it on GitHub, then run the tool again.

Study-guide, subject-order and collection proposals stay changed in this
folder until their pull request is merged; the next tool run notices that
GitHub has them and tidies up. Catalog edits and editorial decisions are built
from GitHub's copy of the project and leave this folder's files unchanged.

Requirements: Node.js 22 or newer, Git, GitHub CLI (signed in with
"gh auth login"), and Python 3 for the catalog tools. The bundled Windows
copies are found automatically.


CATALOG TEXTS AND METADATA

These two tools read and change the source folders in this project folder:
  original_texts - copy, translated_texts - copy, metadata - copy
Those folders are not stored in Git. If they are missing, copy them here from
your master copy first. Update-Collection.cmd stops with an explanation if
they are absent, and so does Edit-Catalog-Item.cmd if only one or two are.

On another computer, in a copy of the project made from GitHub, none of the
three is there. Edit-Catalog-Item.cmd then opens the published catalog
instead: the copy in data\collection, as recent as that folder's last update
from GitHub, without the original texts that are withheld from publication.
It unpacks nothing and creates no source folders. Edits are saved on that
computer as usual, but Publish-Editorial-Decisions.cmd cannot publish them
yet: it checks catalog edits against the source folders and writes them
there, and says so when a folder has none. The launchers are for Windows; on
a Mac or Linux the same editor starts with "node scripts/edit-item-server.mjs"
in the project folder.

Edit-Catalog-Item.cmd
  Correct one item's metadata, original text or English translation, or
  delete an item. Nothing is changed until you publish. The window prints
  the editor's private link and opens it in your browser; if no browser
  page appears, copy that link into your browser's address bar. Keep the
  window open while editing.
  1. Enter the exact catalog ID (case-sensitive) and click Open item.
  2. Make the correction and click Save as pending edit. The edit is recorded
     in %USERPROFILE%\Downloads\subject-edits.json; existing subject decisions
     are preserved, and the source folders and GitHub are not touched. Open
     other items and save more edits; the page lists everything
     pending. Opening an item shows its pending version; Discard pending edit
     forgets it. Earlier .qa\pending-catalog-edits.json entries carry over
     on the next save, including their publication status. The older file
     remains as a recovery copy.
     Clear all pending edits removes every queued correction and deletion
     after confirmation. Subject decisions and existing pull-request tracking
     are kept; changes already applied to source files or GitHub are not undone.
  3. Run Publish-Editorial-Decisions.cmd (below) to publish all pending edits
     as one pull request.
  To delete an item, enter its ID and click Preview deletion (at the end of
  the page). It lists the subject quotations taken from the item and the
  study-guide readings that go with them, read from GitHub and the website;
  the volume PDFs are not changed. Type the ID again and click Mark for
  deletion; the deletion is then pending like an edit.
  Use Update-Collection.cmd to add or rename items.

  Proposed corrections. Anyone can propose a correction from the website:
  "Propose a correction" at the foot of Catalog view opens a page like this
  editor, where a visitor corrects an item and sends the correction.
  - With a GitHub account the proposal arrives as an issue, and GitHub opens
    a pull request for it within a minute ("Correction proposal for <ID>").
    Its description shows every change. Merge it to accept the proposal;
    close it without merging to decline. Merging publishes nothing and
    starts no rebuild: it only adds a small file under proposals\catalog.
    To publish what you accepted, run Publish-Editorial-Decisions.cmd: it
    takes up every accepted proposal that still fits its item, names it in
    its summary and publishes it after you type Y.
    Each account can send three proposals in 24 hours; a fourth is closed
    with an explanation.
  - Without an account the proposal comes by e-mail to the address on the
    website's support page.
  To check or adjust a proposal before it is published, and for one that
  Publish-Editorial-Decisions.cmd says no longer fits its item, use this
  editor: it lists the accepted proposals under "Proposed corrections" near
  the top of the page. Click Review: the item opens with the proposal filled
  in, and a yellow note says what was filled in, what the item already had,
  and what could not be placed because the text has changed since. For a
  proposal that came by e-mail, open "A proposal received by e-mail", paste
  the whole e-mail and click Review the pasted proposal. Check and adjust
  the item, then click Save as pending edit as for any correction; nothing
  is saved before that. Publish-Editorial-Decisions.cmd publishes it with
  your other edits, names the proposer in the pull request and removes the
  proposal from the list. To drop an accepted proposal instead, delete its
  file in proposals\catalog on GitHub.
  One-time setting on GitHub, so that proposals can become pull requests:
  Settings, Actions, General, Workflow permissions, tick "Allow GitHub
  Actions to create and approve pull requests". Until then each proposal's
  issue gets a comment with a link that opens its pull request in one click.

Publish-Editorial-Decisions.cmd
  Publishes, as one pull request, the pending catalog edits and deletions
  and (if one is found) a subject-edits.json exported from the review pages
  (see SUBJECTS below). Corrections proposed on the website that you
  accepted by merging their pull requests are taken up first: each that
  still fits its item becomes a pending edit (as Review and Save as pending
  edit in the editor would make it) and is named with its proposer and
  reason; one that does not fit is named with the reason and left for
  Edit-Catalog-Item.cmd. If you then do not type Y, the edits taken up stay
  pending and can be changed or discarded in the editor.
  It compares the edits with the published catalog,
  shows what changes, and opens the pull request after you type Y. Only the
  pieces of the source archive and the data files that change are uploaded;
  no copy of the repository, no volume PDF and no local rebuild is involved,
  so it takes seconds. GitHub then builds and tests the pull request; if a
  deletion moves quotations to another record, the check adjusts the study
  guides itself and adds the result to the pull request. Merge it on GitHub
  to publish.
  Once the pull request is open, the edits are written to the source folders
  here in one step (one backup .zip under .qa\item-backups; only the changed
  rows of the metadata CSV are rewritten; if any file cannot be replaced,
  none is) so that Update-Collection.cmd cannot undo them, and deleted items
  are removed. Only one copy of this tool runs at a time. The edits stay listed in the
  editor until the pull request is merged; if it is closed without merging,
  the next publication proposes them again (restore the backups to undo them
  here instead). Changing an item's Authorized field changes which wording the
  study guides must show: GitHub's check then adjusts the guides that quote the
  item (a newly authorized quotation joins a guide with a fixed number of
  quotations in place of its last optional one) and lists what it did in a
  comment on the pull request. Translation corrections are approved for propagation to the
  subject compilations and study guides that quote them. Their quoted wording,
  source versions and references are updated together; these corrections are
  included in the pull request rather than held pending for another review.
  New IDs still need Update-Collection.cmd before their corrections can publish.

Update-Collection.cmd
  Propose the whole collection after replacing or adding source files. Keep
  exactly one CSV (with a PIN column) in "metadata - copy" and wait for Dropbox
  to finish syncing first. It packages the publishable sources, builds and
  tests a separate copy, and opens a pull request with only the changed archive
  pieces and volume PDFs. The description lists, by catalog ID, the texts and
  metadata rows that were added, changed or removed.


SUBJECTS: CONNECTIONS AND PASSAGES

These pages run on the live website and keep your work as drafts in that
browser until you export it. Use the same browser for a review session.

Review-Subject-Connections.cmd   Review and edit connections between subjects.
Review-Subject-Passages.cmd      Confirm or reject the passages quoted under
                                 each subject (the unresolved queue), and add
                                 a passage to a subject's compilation.
Open-Editorial-Workspace.cmd     The Subject view with editorial controls.

To publish your decisions:
  1. On Review subject connections or Review quoted passages, click
     Export decisions. This saves subject-edits.json (all published decisions
     plus your drafts) to your Downloads folder.
  2. Double-click Publish-Editorial-Decisions.cmd (or drag the exported file
     onto it; otherwise it reads subject-edits.json and the newest numbered
     subject-decisions export in Downloads).
     It checks the file, shows how many decisions are new or changed, and
     opens a pull request after you type Y, together with any pending catalog
     edits. Published decisions are never dropped, even if the export is
     older.
  3. Merge the pull request on GitHub to publish the decisions.
  Export regularly as a backup: clearing browser data removes drafts.

To add a passage to a subject's compilation, open the subject on Review quoted
passages and open "Add a passage to this subject" below the queue. Enter the
filename ID and the paragraph numbers and click Load passage, highlight the
wording in a paragraph and click "Use selected text" (complete sentences read
best in the study guides), add a note if you like, and click "Add passage to
this subject". The page lists the passages added in this browser and refuses
one the subject already quotes. Export decisions includes them, and
Publish-Editorial-Decisions.cmd checks each against the website (the source
text must be unchanged since it was chosen, and the subject must not quote it
yet), then publishes it as an editorial selection in
data/subject-additions.json with its exact ranges as a confirmed decision.
GitHub reconciles the subject's study guide, which receives the passage as a
reading that is left out; show it with Edit-Study-Guide.cmd once the pull
request is merged. Added passages leave the browser's draft by themselves
once the website shows them.
An added passage exists only in the browser until you click Export decisions:
the page marks each one "not exported yet" or "exported", and shows an Export
decisions button while any is waiting. The publisher reads exported files
only, and says so when a file holds no added passage.

The export is named subject-edits.json, like the file in Downloads that holds
the pending catalog edits. If the browser saves the export over that file, or
the file is removed, the pending catalog edits are not lost: the tools keep a
copy in .qa\catalog-edits-recovery.json, restore the edits from it and say
that they did.


STUDY GUIDES

Edit-Study-Guide.cmd
  Change a guide's title, introduction, reading arc, the order of its readings
  and the note explaining each one's place, which sentences of each reading
  are shown, which readings are left out, its discussion questions, the
  invitations under "Continue exploring", and its comparative readings.
  1. Type part of a title, choose the guide and click Open guide. Each reading
     shows its quotation, taken from the published website.
  2. Make the changes and click Save on this computer. The tool checks them
     against the website's rules (for example, the number of questions a guide
     may have, and that [1], [2] ... in the introduction match the comparative
     readings). The previous file is backed up under .qa\guide-backups (one
     .zip per save).
  3. Save other guides if you like, then click Propose saved guides. All
     saved guides go into one pull request, whose description says what
     changed in each guide. Merge it on GitHub to publish.
  Under each reading, "Choose sentences" lists the whole passage: tick the
  sentences to show (the wording itself never changes). "Leave out" keeps a
  reading out of the published guide; it stays listed in the editor so it can
  be put back. A reading with an authorized translation keeps at least one
  authorized sentence and cannot be left out. These checks need the published
  website (or a local build) to read the source text.
  The quotations a guide can contain come from the subject's reviewed passages
  and are not added here. New guides are still written with an assistant.

SUBJECT ORDER

Update-Subject-Order.cmd
  After editing "subjects - reference.docx" (the thematic subject order and
  its 19 headings), regenerate the order and open a pull request with both
  files. The description lists subjects and headings that moved.


VOLUME PDFs

Add or replace PDFs in "pdf_volumes - copy" and run Update-Collection.cmd,
which includes them in its pull request (or propose them with Git or the
GitHub website). After merging, the deployment copies changed PDFs to the
separate PDF site automatically; see "Volume PDF site" in README.md for its
one-time setup.


BACKUPS AND THE .qa FOLDER

.qa holds the tools' working files: legacy pending edits and the backups
that Edit-Catalog-Item and Edit-Study-Guide write. Each backup is one .zip
named by date and time, so Dropbox syncs one file per change. To undo a
change, open the .zip in File Explorer and copy its files back into this
project folder (they keep their folder names, for example "metadata - copy"
or "study-guides"); an item backup's manifest.json lists which files existed.

Tidy-QA-Folder.cmd
  Run once after updating the tools. It turns older backup folders into one
  .zip each and removes the copies of the whole project that earlier
  versions of the tools left in .qa (deletion previews and pull request
  checkouts), which hold most of its files. A copy whose Git history or files
  are not on GitHub is kept and named. It shows what it will do and changes
  nothing until you type Y.
