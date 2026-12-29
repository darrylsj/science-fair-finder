# Science Fair Finder

A phone-friendly web page for the Greene Scholars Program (GSP) science fair.

There are three views:

| View | Address | Who | Password |
|---|---|---|---|
| **Public** | `/` | Families and visitors: search by first name or a word from the project, see the table on the map (first name and last initial only) | none |
| **Judge** | `/judge.html` | Judges pick their name once and get their bracket as cards: swipe between scholars, **Mark as judged**, or **Not at table?**. One judge's mark is enough for the whole bracket, and the judge's name is saved with it | judge code (built into the judge QR poster) |
| **Admin** | `/admin.html` | Three tabs. **Check-in**: tap **Arrived** as each scholar checks in, move or mark absent. **Tables**: walk the room, check who is really at each table, fix moves on the spot; the red "to find" list collects anyone missed on the walk or flagged by a judge. **Judging**: what is left, by project, bracket and judge | desk password |
| **Setup and printing** | `/setup.html` | The previous desk page: upload the roster and brackets, make the seating plan, print posters and lists. Linked from the bottom of Check-in | desk password |

The public, judge and admin pages are made for a phone held upright; on a bigger screen they show the same column, centred.

Every phone updates within a second or two of a check-in.

It ships with two maps, redrawn from the GSP layout drawings (the Bellarmine originals are in `docs/source-maps/`).
The map supports pinch, drag and double-tap zoom, and on an iPad held sideways the list and map sit side by side.

| Fair | Venue | Tables | Notes |
|---|---|---|---|
| 2027 | Bellarmine gym | 46 | default; draft on the 2026 table positions, grade areas only (no separate Expo tables) |
| 2026 | Bellarmine gym | 46 | the reference map |

All scholars in the test data are **fake** (names like "Zora Dryrun").

## What is in this folder

| Path | What it is |
|---|---|
| `public/` | The website: judge page, check-in page, maps, fake rosters |
| `src/index.js` | The small server program that runs on Cloudflare and stores check-ins |
| `tools/build_layouts.py` | **Python** - edit this to change a map or add a new year |
| `tools/make_test_roster.py` | **Python** - makes the fake scholars |
| `wrangler.jsonc` | Settings Cloudflare reads when it deploys |

## Put it on the internet (Cloudflare, free plan)

1. Sign in at <https://dash.cloudflare.com> and go to **Workers & Pages**.
2. Choose **Create**, then **Import a repository**, and connect your GitHub account.
3. Pick the `science-fair-finder` repository and press **Deploy**. Leave the build settings as they are.
4. After a minute Cloudflare shows the address, like `https://science-fair-finder.YOURNAME.workers.dev`.

From then on, every change pushed to GitHub goes live by itself.

The site starts in **test mode** (yellow banner): the judge code is `judge-demo`, the desk password is `admin-demo`, and uploading a real roster is switched off.

### Before using real scholar names

In Cloudflare open the Worker, then **Settings > Variables and Secrets**, and add two **secrets**:

- `JUDGE_CODE` - printed in the judge packet (something like `gsp-rocket-27`)
- `ADMIN_CODE` - the check-in desk password, shared only by the one or two people entering scholars

Once both exist the yellow banner disappears, the demo codes stop working, and roster upload turns on.

Nobody types an address: on the check-in page open **QR code posters** and print the **Visitor poster** (opens the public view)
and the **Judge poster** (opens the judge view already signed in; the code rides after the `#`, which never leaves the phone).

## Before fair day (new for 2027)

1. **Upload the roster** (check-in desk > Roster tools). Columns: name, number (the Entry ID, like `Hyp-0042`), grade, category, title.
2. **Add the brackets** when they are final: upload a file with just `number` and `bracket` (like `7-2`) and choose
   "Update scholars already here". Nothing else is lost.
3. **Make the seating plan**: "Seat everyone without a table". Each scholar gets a table in their grade's area,
   with bracket-mates at the same or neighbouring tables. (Scholars are sent to a table, not to a lettered place at it.) Move anyone by tapping their name, then a table.
4. **Print** (check-in desk > Things to print): check-in lists for the four grade desks, table cards, bracket lists,
   the one-page gym map with the judge QR code for judge packets, and the QR posters.

## On fair day

1. Each check-in desk opens `/admin.html`, signs in, and taps its grades (3-4, 5-6, 7-8 or 9-10).
2. When a scholar arrives, tap **Arrived** next to their name. Their table is already known, so that is the whole job.
   Every tap has an Undo button.
3. A scholar who is not coming: tap their name, then **Absent**. Judges see "Absent" and stop looking.
4. Judges scan the QR code, pick their **bracket**, and see all of their scholars with table numbers, lit up on the map.
   They tap "Mark as judged" as they go and see "judged 3 of 5".
5. Visitors use the public view. It never says a scholar is absent, only "not here yet".
   The public view never shows the judge code or the check-in password, not even the test ones.
6. **Who is at a table?** Tap any table on the map (all three views). A card slides up with the table number and,
   for each scholar, their name, experiment and whether they have arrived. Tap a scholar in the card to pick them.
   Each experiment gets a small picture chosen from the words in its title, on a circle in the scholar's grade colour.
   To change the pictures, edit the `ICONS` list in `public/js/common.js`.
   The card can be tucked away to free up the map: tap the grey grab handle on its top edge, or swipe the card down,
   and it slides down to a slim bar ("Table 22 · Grade 7 · 4 scholars"). Tap the bar to bring it back. The card also
   tucks itself away after 30 seconds without a touch (`TUCK_AFTER_MS` in `public/js/common.js`).
7. **Names:** the judge and public views show first name and last initial only ("Olivia S."). Full names are sent
   to the check-in desk only. Judges and visitors search by first name, Entry ID or project.
   Judging brackets are for judges and the check-in desk only: the public view does not show them, and the server
   does not send them to visitors.

## Change a map or add a year

```
python3 tools/build_layouts.py
python3 tools/make_test_roster.py
```

Open `tools/build_layouts.py`. For 2027, replace the body of `make_2027()` with its own table list (copy `make_2026()` as a start) and move the tables to match the new drawing
(positions are in feet from the top-left corner), add it to `LAYOUTS`, run the two commands, and push to GitHub.

## Try it on your own computer (optional)

```
npm install
npm run dev
```

Then open <http://localhost:8787>.

## Good to know

- **Cost.** The free Cloudflare plan allows 100,000 requests a day. A fair with 130 judges and 140 check-ins
  should stay well under that because phones hold one live connection and only re-download the list when
  something changes. If it ever gets close, the $5/month paid plan removes the worry.
- **Privacy.** The public view has no password, so once a real roster is uploaded, scholar names, grades, project titles
  and table numbers can be read by anyone who has the address. Pages ask search engines not to index them, and no real roster is stored in this repository. Delete the roster after the fair
  (Roster tools > Delete this roster).
- **Works through Wi-Fi drops.** Once a phone has opened the site, it keeps a copy of the pages, the maps and the last
  scholar list. With no signal it still opens and searches, and says how old its list is. Check-ins and "judged" marks
  need a connection; the desk is told clearly when one did not save.
- **Phones held upright** show the room turned a quarter turn so tables are bigger; sideways shows the printed-map view.
- **Next ideas.** QR "you are here" signs at aisle ends, then NFC tags - see the wayfinding notes in the Claude project.

## Tests

`npm test` runs the checks in `tests/` against a local copy of the app. Start the app first with
`npx wrangler dev --port 8787` (leave the access codes unset so the test codes work).

## Upgrading and rolling back the phone screens (Dec 2026)

The database changes only add things. Nothing existing is changed or removed:

- `judged` gets a `judge_name` column. Marks saved before this have an empty name and still count as judged.
- New table `tofind`: who is on the "to find" list. Entries are never removed; when the scholar turns up the entry gets `found_at`, `found_by` and `found_how`.
- New table `walked`: which tables someone has walked, by whom and when.

Tested by filling a database with the previous version (fake roster, arrivals, a moved scholar, marks from two phones), then starting this version on a copy: every scholar, table, arrival and mark came through unchanged.

To roll back, deploy the previous commit. The older code ignores the new column and the two new tables, so arrivals, tables and marks keep working; only the judge names, the to-find list and the walked tables stop showing (they stay stored, and come back if this version is deployed again).
