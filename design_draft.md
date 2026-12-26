# HAIP operations module

*   **Author:** Sharath D.
*   **Status:** Draft. Problem, goals, how it works and other ways considered: approved by the owner. Build plan: waiting for approval
*   **Date:** 2026-12-23
*   **First businesses:** caravans and villas. Hotels, resorts and service apartments follow.

--------------------------------------------------------------------------------

## Words used here

| Word | Meaning |
|---|---|
| HAIP | The system the business logs in to. It already holds leads, bookings and payments |
| Jolliday | The guest's phone app for one booking: IDs, indemnity, extras, help, Wi-Fi |
| Unit | One caravan or one villa |
| Booking file | The operations side of one booking: checks, people, costs, what happened |
| Staff page | A private link on a staff member's phone with their jobs. No login |
| Indemnity | The paper a guest signs to accept the risks |
| Operations manager | The person who answers for the day. In a small team this is the owner |

## Overview

One place in HAIP where a team gets a unit ready, welcomes the guest, looks after them, and closes the booking.

| Who | Uses |
|---|---|
| Owner, operations manager, reservations and front desk | HAIP, with their own login |
| Driver, helper, caretaker, cook, cleaner, technician | WhatsApp and their staff page |
| Guest | Jolliday. A guest who will not use it can be handled by staff in HAIP |

## The Problem

A lot works already, but it is spread out, some of it has no screen, and it stops working when a booking changes.

**Works today**

*   Caravans: a 12-point check before leaving with helper photos, driver and helper, odometer, return check, trip costs and report.
*   Villas: ready-to-welcome check, caretaker, cook and cleaner, meals, cleaning every 3rd day on stays of 4 nights or more, check-out inspection, deposit decision.
*   Both: IDs, indemnity and balance in Jolliday with reminders, a "is all well?" message on day 2, shifts and leave, who is alerted next, and a page for each staff member with their jobs and next 7 days.

**Not safe enough**

1.  A guest who writes "there is smoke" in Jolliday under an ordinary request is treated as an ordinary request. Only WhatsApp messages are read for safety words. Jolliday has an Emergency button, but the text is not checked. The word list itself is short and English only: it has "fire" and "accident" but not "smoke", "gas", "shock" or "snake".
2.  A request typed in by staff for a caller always goes to the front desk as "normal". At night it waits until morning, whatever it says.
3.  A guest is not told when a fix is running late.

**Missing**

1.  The eight approved screens. The server side is ready.
2.  When a booking's dates or unit change, the booking file does not follow. The crew is not checked again and cleaning days do not move.
3.  No step for a guest who never arrives.
4.  When a unit is taken off sale for a serious fault, nobody is told which guests are already booked in it.
5.  No screen to change a checklist. No checklist for the days during a stay.
6.  Managers cannot see all jobs in one list. Each staff member sees only their own.
7.  Papers, faults, repeat services and supplies have a screen for caravans only.
8.  Several units with the same problem cannot be handled as one.
9.  No shift handover, and no list of found items.

Number 8 waits for the first hotel or resort. Two caravans or separate villas rarely share one fault.

## Goals

1.  **Safe first.** Any safety word, from any place, alerts the manager on duty and the owners at once.
2.  **One path for every guest request,** as described in the nine steps below.
3.  **The file follows the booking.** New dates, a new unit, a cancellation or a no-show update the jobs, the people and the alerts.
4.  **The eight approved screens,** exactly as drawn. The new map replaces today's map and keeps every alert it has.
5.  **Five more screens,** each drawn and approved by you before building: Jobs, Checklists, Maintenance, Shift handover, Found items.
6.  **Checklists for each moment:** before arrival, welcome, during, leaving, after, and repeating (weekly, monthly). For the whole business or one unit.
7.  **Villas get what caravans have:** papers, faults, repeat services and supplies.
8.  **Each business changes its own rules** without a developer.
9.  **Each business sees only what fits it.** A villa never sees an odometer.

**How we know it works:** requests accepted in time, requests fixed in time, units ready on time, and how many requests a guest had to repeat. HAIP already measures the first three.

## Non-Goals

*   No hotel billing: room charges, night audit, key cards, restaurant bills.
*   No room status board yet. It comes with the first hotel.
*   Showing lock codes to guests comes with service apartments. Villas have a caretaker, caravans have a driver.
*   HAIP does not file Form C, the police form for foreign guests. The reminder stays.
*   No new staff app, no staff pay.

## One guest request, start to finish

| Step | What must happen | Change needed |
|---|---|---|
| 1. Arrives | Jolliday, WhatsApp, a call or in person: one request on one board | Staff can add one from the board, with its type and urgency. The guest sees it in Jolliday too |
| 2. Sorted | Type, unit, booking, urgency | Safety words are read everywhere |
| 3. Repeats | The same guest asking again joins the open request, whichever way they ask | Works on WhatsApp only today |
| 4. Taken | Everyone on duty for it is alerted. The first to accept has it. If nobody does, the next person | Works |
| 5. Guest answered | Who has it and what happens next | Works in Jolliday. WhatsApp gets a general reply |
| 6. Work | On the way, photos, notes, cause | Works |
| 7. Kept informed | If it will be late, the guest is told once, with a new time chosen by staff | Missing |
| 8. Closed | HAIP asks "Is it fixed?". No answer in 24 hours closes it. If the question cannot be sent, staff confirm by phone | Today WhatsApp requests that cannot be asked close at once |
| 9. Learned from | The same fault three times: HAIP suggests a repair, the manager books it | Counted today, no screen |

A request still open when the guest leaves stays open for the team and is marked "guest has left". A complaint after leaving opens a new one for the operations manager.

**What travels when a request changes hands:** what the guest said, what was tried, what the guest was promised, and what is needed next.

## The two journeys

### A caravan trip

1.  **Booked:** file opens. Reservations adds route, pickup and included km.
2.  **3 days before:** driver and helper picked, brief sent. Missing IDs, signature or balance show on Arrivals.
3.  **1 day before:** helper sends photos for each check. A serious fault stops the trip.
4.  **Leaving:** the operations manager sends it off with the odometer. It cannot leave with the balance unpaid.
5.  **On the road:** guest requests, route changes, fuel and toll bills by photo.
6.  **Breakdown:** the driver reports it. The manager is alerted at once, sees the location, and picks: repair on the road, another caravan, or end the trip. The guest is told what was decided.
7.  **Back:** odometer, photos compared with the start, damage noted.
8.  **Close:** extra km, costs, deposit, report. Cleaning and restock jobs open for the next trip.

### A villa stay

1.  **Booked:** file opens. The usual caretaker, cook and cleaner are filled in.
2.  **3 days before:** ready checks open. Missing items show on Arrivals. Meals planned.
3.  **Welcome:** caretaker meets the guest, checks IDs, shows the pool rules, hands over keys, notes the deposit.
4.  **During:** cleaning on set days, meals confirmed each day, guest requests.
5.  **Leaving:** inspection with photos, damage and missing items.
6.  **Between two guests:** if one leaves at 11 am and the next comes at 2 pm, cleaning gets a due time before 2 pm. If it will be late, the operations manager is told first and decides what the guest is offered.
7.  **Close:** deposit decided, balance collected, file closed.

## When things do not go to plan

| Situation | What HAIP does | Who decides |
|---|---|---|
| Dates change or stay is extended | Jobs move. Crew and next booking are checked for a clash | Reservations |
| Unit changes | New unit's checks open. Old unit's jobs close. Staff are told | Operations manager |
| Guest arrives early | Shows if the unit is ready. Early check-in stays a paid extra if the business sells it | Front desk |
| Guest is late | New arrival time saved. Driver or caretaker told | Front desk |
| Guest never arrives | A "did not arrive" step. Jobs stop. Money is not touched | Operations manager |
| Balance unpaid | Caravan does not leave. Villa: warn, and follow the business's own rule | Owner or manager |
| Damage | Before and after photos, a proposed amount, the guest is told | Owner or manager |
| Unit taken off sale | Lists every booking affected, with a job to call each guest | Operations manager |
| Emergency | Manager on duty and every owner alerted together. The guest sees 112 and the business's number. HAIP never calls 112 itself | Manager on duty |
| No internet for the guest | They call. Staff add the request for them | Front desk |

## Who does what

| Step | Does it | Answers for it | Is told |
|---|---|---|---|
| Unit ready | Helper, or caretaker and cleaner | Operations manager | Front desk |
| IDs, signature, balance | Guest in Jolliday. Front desk chases | Operations manager | Owner, if money is missing on the day |
| Guest request | First person on duty to accept | Operations manager | Guest |
| Money back, price change, deposit kept | Owner or manager only | Owner | Guest |
| Shifts and leave | Operations manager | Owner | Staff |

## What could go wrong

| Risk | Chance | Harm | How we reduce it |
|---|---|---|---|
| Safety message missed | Low | High | Read every message. Alert people first, reply second |
| Alert reaches nobody | Medium | High | Next person, then the owner. The alerts screen shows who cannot be reached |
| Too many alerts, so staff ignore them | High | High | Alert only for new guest requests, serious faults, and late work. Never for a checklist line |
| A moved booking leaves old jobs behind | High | Medium | Jobs follow the booking. Finished work is kept |
| Checklists do not match real work | High | Medium | Ratha's own SOPs. One real trip as soon as jobs work, before the later steps are built |
| IDs or phone numbers seen by the wrong person | Low | High | Staff pages never show them. Every reveal is recorded |
| Operations jobs mix with sales tasks | Medium | Medium | Separate lists |

## How we stay careful

1.  Each part is written, checked by independent reviewers, then approved by the owner before building.
2.  Each part is built and tested with made-up guests before it reaches genhaip.com.
3.  It is switched on for one client and one real booking first. It stays off for everyone else.
4.  Guests receive nothing new until the owner switches it on.

## Starting rules, which each business can change

*   Villa guest with money owing: staff see a warning and a manager must allow the check-in.
*   Cleaned villa: one person cleans. There is no second check.
*   Late fix: the guest is told when the promised time has passed, once automatic work is on.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### The idea in one picture

```text
Booking (dates, unit, guest, money)
   |
   |  "follow": compares the booking with its file, every few minutes and at once after an edit
   v
Booking file ---- checklists ----> Jobs ----> staff page / WhatsApp photo ----> done
   |                                 |
   |                                 +-- late ----+
   |                                              v
Guest: Jolliday, WhatsApp, call, desk --------> Alerts (person on duty, next person, owner)
   |                                              |
   +--------------- told: taken, on the way, late, fixed? <-+
```

Three kinds of work, kept apart on purpose:

| Kind | Example | Alerts people? | Stored in (already exists) |
|---|---|---|---|
| Request | "AC stopped" | At once | `ops_items` |
| Job | Clean the villa by 1 pm | Only when late | `ops_jobs` with `ops_job_items` |
| Fault or service | Generator oil every 90 days | When it becomes a late job. A serious fault alerts at once | `ops_defects`, `ops_services` |

Nothing here goes into the sales team's `tasks`.

### 1. Safety words everywhere

*   Every message is read the moment it is saved: Jolliday, WhatsApp, Instagram, and requests typed in by staff. This happens before the AI, before automatic replies, and even when the AI is switched off for that chat, the request is already closed, or Jolliday would refuse the message because too many requests are open.
*   The list grows: smoke, gas leak, burning, electric shock, spark, bleeding, unconscious, chest pain, snake, drowning, child missing, brake failure, plus common Hindi and Kannada words written in English letters. A fluent speaker checks those before use. Each business can add its own.

| Who wrote it | What happens |
|---|---|
| A guest from one day before arrival to one day after leaving | Critical request. The manager on duty and every owner are alerted together, at any hour. Jolliday shows 112 and the business's emergency number |
| Someone with no booking then: a family member's phone, or a sales enquiry | Only strong phrases ("accident happened", "there is a fire", "not breathing") ring the manager on duty at any hour. Single words like "hospital" wait until morning. Owners are not alerted at once, only if no manager answers |

*   If the words come inside a request that is already open, that request changes to the emergency order of people and times, even if someone had accepted it.
*   A message that Jolliday refuses, or that arrives on a closed request, joins the booking's open safety alert or opens one. The old request stays as it was.
*   False alarms will happen. "Not an emergency" is one tap, recorded. A request that a word had raised gets back its type, people and promised time, which the timeline kept when it was raised. An alert that was only about the word is closed, and the guest is not asked anything. Alerting too often is the accepted cost.

### 2. One board for every request

*   **Adding one for a caller:** "Add request" on the live board: pick the guest or unit, the type, how urgent, one line, a photo. With a booking it is stored as a Jolliday request marked "typed in by Priya", so every existing screen, result and message includes it. With only a unit it uses the existing way to add a problem for a unit. It works for businesses that have Jolliday switched off too: the guest is sent nothing, not even "Is it fixed?", and it closes when staff mark it fixed. The "service request" on a booking stays for things planned ahead, like a cake on arrival; its text is read for safety words too.
*   **Same problem twice:** when a guest picks a type they already have open, Jolliday asks "Is this about 'AC not cooling'?" Yes adds the message to that request and alerts its helper. A WhatsApp message joins the open request about the same kind of problem, as today, and from now on also when that request came from Jolliday. Staff can join two requests by hand: the newer one closes and points to the older one.
*   **Taking a request:** the first person to accept has it. This is decided in the database in one step, so two people can never both get it, and an alert to the next person can never cross with an accept.
*   **Running late:** ten minutes before the promised time, the helper is asked for a new time (15, 30 or 60 minutes). If they choose one, the guest is told it, and the check starts again for the new time. If nobody answers and the time passes, the guest is told once that it is taking longer, and the manager is alerted. This covers requests nobody has accepted yet.
*   **The first promise is kept** in its own field, set once. Results use it, so asking for more time never makes a late job look on time.
*   **Closing:** if "Is it fixed?" cannot be sent, the board shows it under "Ask the guest" and staff record the answer. This is today's "waiting for the guest" state, not a new one. After 24 hours it closes as "not confirmed".
*   **Keeps coming back:** "How we did" already lists problems seen three times in 30 days. The manager sees "Book a repair" there and on the request. HAIP suggests it and does not open one by itself, because three broken things can be three different things.

### 3. The file follows the booking

*   Each file remembers the unit, dates, times and people it was planned for. One function, "follow", compares that with the booking and corrects the difference. Running it twice changes nothing.
*   It runs right after a booking is edited in HAIP and every 5 minutes. The second run catches the other places that change bookings: calendar imports, unpaid bookings released, paid late check-outs and channel sync.
*   Follow becomes the only code that cancels or reopens a file. Today one function cancels, called from four places, and nothing reopens. Those four call follow instead. It also fills in anything a file is missing, so files made while older code was running are put right.
*   Follow, and every other change to a file, first locks that file. An automatic correction cannot wipe out what a manager is saving.

| Change | Before the guest arrives | While the guest is there |
|---|---|---|
| Dates or times | Due times move. Driver, helper and licence are checked again | Unfinished cleaning days are planned again. Finished ones stay |
| Unit | The old unit's checklist closes and a new one opens for the new unit. Paid extras, meals and the guest's forms move with the booking | Only through "Move the guest" or "Change caravan" |
| Cancelled | File and open jobs close. A paid extra goes to the manager as "refund or keep" | Nothing closes by itself. Arrivals shows it first, with two buttons: "Guest is still here" keeps everything, "Guest has left" starts the normal check-out or return |
| Brought back | The same file reopens with a fresh checklist | Not possible |

*   **Checks belong to one unit.** Every check and photo comparison reads the file's newest checklist of that kind that was not cancelled, whether it is still open or finished. When the unit changes, the old one is cancelled and a new one opens, also when the booking later goes back to the first unit. If the file was already "ready", it is not ready any more, and the results count it that way. Today the oldest checklist is used, which would let a changed caravan leave on the wrong checks.
*   **Clash found:** the change is not refused. "Pick another driver" shows at the top of Arrivals.
*   **People already told are told again.** HAIP remembers what each person was told. If the unit, the time or the driver changes after the crew brief or the guest's pre-trip message went out, the people who got it get one correction. Other messages ("is all well?", review, deposit) are never repeated. A guest told "Ravi, 10 am" must hear when that is no longer true. The message the crew already gets after a paid time change stays until then, and this correction replaces it.
*   **Caravan replaced on the road:** rare with two caravans, so no new table. The trip keeps a short list of earlier caravans, each with its own start and end odometer. Distance, extra km, last reading and service km add them up. The odometer photo at the swap closes the first caravan and not the trip.
*   **Did not arrive:** offered 3 hours after the arrival time, and only a person can press it. The file shows it clearly. Jobs stop, the crew is told, and the "is all well?", review and reminder messages stop. The booking and its money do not change. One tap brings it back.

### 4. Jobs

*   A job has: what, which unit, who, due by, checklist, photos, a note. It can belong to a booking or to a unit only.
*   **Where jobs come from:** the file (get ready, daily, leaving, clean after), a service that has come due, a fault, something found, or a manager typing one in.
*   **When a job is finished:** by itself, when its last "must be done" line is filled, from the staff page or by WhatsApp photo. A job without such lines ends when all its lines are ticked, or with a Done button. A "ready" job also ends when the guest arrives. A finished checklist can still be read and compared. A manager can reopen a job. After each WhatsApp photo, the reply says what is left and gives the link to the job.
*   The first person to finish a line has it, decided in the database. The second person sees who did it.
*   **Clean after a guest** is its own kind of job. Today every "cleaning" job is treated as a clean during the stay and is cancelled at check-out, so the two must not share a name. It opens when staff press check-out or return, or at the planned leaving time if nobody does. It goes to the helper on that trip or the cleaner on that stay, else to whoever is on duty for cleaning. It is due before the next arrival at that unit, less the business's buffer, or by 11 am the next day. If a caravan was swapped, each caravan gets its own.
*   **No double work:** above the "ready" checklist HAIP shows "Cleaned, 11:40 by Meena" or "Not cleaned yet", read from this unit's latest clean. It is not a line in the list, so no business's saved list has to change, and it never blocks.
*   **Daily jobs** open at 6 am local time for each unit with a guest that day, for the person on the file, due by 11 am. One per unit per day.
*   **Late:** 15 minutes past due. The operations manager gets one message with every late job, the next arrival first, and one link. New late jobs join the same list, and it is sent again at most once an hour. It closes when none is late. It never moves to the next person, never repeats by itself, and nobody is chased to "fix" it.
*   **On the staff page,** the person opens a job, ticks lines and adds photos. This is new: today that page only lists the week.

### 5. Checklists

| Moment | Caravan | Villa |
|---|---|---|
| Before arrival | Ready to leave (today's 12 lines) | Ready to welcome (today's 11 lines) |
| Welcome (with the Jobs step) | Extra lines on the same screen as the send-off | Extra lines on the check-in screen |
| Each day (step 7) | Water, gas, waste tank, tyres. Off until turned on | Off until turned on |
| Leaving | Back from the trip (exists) | Check-out inspection (exists) |
| After (with the Jobs step) | Clean, empty tanks, restock | Clean, linen, restock |
| Repeating (step 7) | By date or km | By date |

*   A manager can add, reword, reorder or remove lines, mark a line "must be done", and ask for a photo. A unit can have its own copy. An example photo comes in step 7. The Checklists screen shows only the moments that work already.
*   A change applies to jobs opened afterwards. Jobs already open keep their words, and the screen says so.
*   Money is not a checklist rule. The balance and the deposit are checked by themselves at send-off and check-in (section 9). The payment line only shows the status, so removing it from a list changes nothing.
*   New lists start with neutral lines. Ratha's SOP lines go only into Ratha's own workspace.

### 6. Maintenance for every unit

*   Today's Fleet screen becomes Maintenance and opens for villas. Caravans keep km, vehicle papers and the driver licence rule. Villas get their own papers: insurance, fire safety, trade licence, other.
*   **Repeating service:** "every 90 days" or "every 5,000 km", whichever comes first. A week before, or 500 km before, a job opens. When it is done, the next one is set from that day.
*   **Serious fault:** the unit comes off sale, as today. A fault raised by an AI photo reading blocks the unit until a manager looks at it, but starts nothing else.
*   **Calling booked guests:** the manager confirms the fault and types the expected repair date. Only then are the guests booked before that date listed, each with one job to call. The unit stays off sale for as long as the fault is open: until the repair date or the next 7 days, whichever is later. If the date passes and the fault is still open, it shows on the manager's late list.
*   **Villas get the caravan rule:** a guest cannot be checked in while a serious fault is open on that villa, unless a manager allows it, which is recorded. Today only caravans are stopped.

### 7. Screens

**Approved, built exactly as drawn:** Live requests, One request, Arrivals, Extras, Map, Who gets alerted, How we did, Your guest app.

**To be drawn for approval first:**

| Screen | Shows |
|---|---|
| Jobs | Today, tomorrow, week. By person or by unit. Late first. Add, give, mark done |
| Checklists | The moments that work so far, up to six, lines with photo and "must be done", one unit's own copy |
| Maintenance | One card per unit: papers, faults, services, supplies |
| Shift handover | Open requests, late jobs, today's arrivals and leavings, promises made, one note. "I have taken over" records who and when. **The owner decides: now, or with the first hotel** |
| Found items | The jobs of the kind "found". The title says what, and its lines are: where and photo, kept where, given to whom. The last line finishes it. A guest's "Lost something" can be matched to it |
| Automatic work | Off or On, from which arrival date, "4 jobs, 0 messages", the rules, the business's own safety words |

*   One new menu area, **Operations**, in four groups: Today, Units, Team, Guests. Ops links leave the Today and Bookings menus. Old addresses keep working.
*   "Who gets alerted" is per request type. Today's "If nobody answers" page becomes its second tab, "Everything else", so no setting is lost.
*   Screens refresh by themselves every 20 seconds while open, and at once after your own action.

### 8. Who may do what

| Action | Owner, manager | Operations role | Reservations | Concierge | Front desk | Staff page |
|---|---|---|---|---|---|---|
| See requests, arrivals, jobs | Yes | Yes | Yes | Yes | Yes | Own only |
| Take, write, mark fixed, finish a job | Yes | Yes | No | Yes | Yes | Own only |
| Add a request for a caller | Yes | Yes | Yes (new) | Yes | Yes | No |
| Give work to someone | Yes | Yes | No | Yes | Yes | No |
| Route and pickup point on a file | Yes | Yes | Yes (new) | Yes | Yes | No |
| Accept a trip: km included and price of extra km | Yes | Yes | No | Yes | Yes | No |
| Save a guest's new arrival time | Yes | Yes (new) | Yes | Yes (new) | Yes (new) | No |
| Send off, check in, deposit, checklists, rules, alerts | Yes | Yes | No | No | No | No |
| Phone numbers and IDs, shown on request and recorded | Yes | No | Yes | Yes | No | Never |

*   The "new" ones need no new permission. Those three actions accept either of two that exist: working on operations, or editing bookings. Before release, HAIP lists the business's own custom roles that gain something, so nobody is surprised.
*   Anyone who may take a request can still call the guest through the office line. The number stays hidden.
*   **Amounts:** the booking file shows its money today to anyone who can see operations. It will start following the booking permission, like the other pages.

### 9. Rules each business sets

| Rule | Caravan | Villa |
|---|---|---|
| Balance owed at the start | Cannot leave | Manager must allow, with a reason, recorded |
| Buffer between a clean and the next arrival | 3 hours | 1 hour |
| The business's own safety words | None | None |
| Someone with no booking can ring the manager | On | On |

The deposit works as today: a caravan cannot leave without it, and a villa check-in only shows it.

### 10. What changes in the database

One new migration, 239, after 238. It only adds columns and two "only one of these" rules. No new tables, no new permissions.

| Table and column | Type, when empty | Meaning | Used from step |
|---|---|---|---|
| `ops_settings.auto_work_on` | yes/no, no | The switch | 5 |
| `ops_settings.auto_work_from` | date, empty | Automatic work is for bookings arriving on or after this date | 5 |
| `ops_settings.rules` | JSON, empty = the table in section 9 | `balance_at_start` (`block`, `ask`, `show`), `clean_buffer_hours` (0 to 24), `safety_words` (up to 50), `ring_without_booking` (yes/no) | 4 |
| `ops_files.planned` | JSON, empty = follow fills it silently | Unit, dates, times, driver, helper the file was last planned for | 4 |
| `ops_files.no_show_at` | time, empty | "Did not arrive" | 4 |
| `ops_files.details.earlier_units` | list inside the existing details. Not written at all until a swap, because older code refuses a field it does not know | Unit, start and end odometer, from and to | 4 |
| `ops_jobs.title` / `note` | text 160 / text, empty | For typed-in and found jobs | 5 |
| `ops_jobs.finished_by_staff_id` / `finished_by_user_id` | id / id, empty | Who finished it. When is the existing `completed_at` | 4 |
| `ops_jobs.late_told_at` | time, empty | On the late list | 5 |
| `ops_jobs.source_key` | text 120, empty | Where it came from. Unique per business: the same job cannot open twice | 4 |
| `ops_services.repeat_days` / `repeat_km` / `staff_id` / `checklist` | number / number / id / JSON, empty | Repeating services | 7 |
| `ops_defects.fix_expected_on` / `confirmed_at` / `confirmed_by` | date / time / id, empty | Repair date, and the manager's confirmation | 7 |
| `ops_items.first_promise_at` | time, empty | Set at the first accept, never changed | 4 |
| `ops_items.joined_into_id` | id, empty | Joined by hand into this other request | 7 |
| `ops_items.new_time_asked_at` / `late_told_at` | time, empty | Helper asked; guest told. A new time clears both | 7 |
| `ops_auto_messages.told` / `corrected_at` | JSON / time, empty | What the person was told; when a correction went | 7 |

*   **Who typed a request** is the existing `ops_items.created_by`.
*   **The two rules:** one job per `source_key` in a business; and one open checklist per file and kind, for "ready", "return" and "inspection" only. Before they are added, doubles are put right: the one with the most lines filled stays, the other is cancelled.
*   **Keys:** `clean_after:<booking>:<unit>`, `daily:<unit>:<date>`, `clean:<file>:<date>`, `addons:<order>`, `service:<service>:<due>`, `call:<fault>:<booking>`, `found:<request>`. Editing a time never opens a second job. If a cancelled job has the key, that job is opened again, so a stay can be shortened and extended.
*   **Job kinds added:** `welcome`, `clean_after`, `daily`, `service`, `call`, `found`, `task`. The existing kind `addons` (paid extras to deliver) stays and appears in Jobs too.
*   **The late list** is one request of the kind `late_jobs` for the operations manager. The alert code is told, in one place, to alert this kind once and nothing more.
*   **Old data, once and silently:** jobs of ended bookings are closed, cleaning jobs get their key. An empty `told` is never compared, so nobody gets a correction for an old message.
*   **Erasing a guest** also removes the photos and notes of found and call jobs linked to them.

### 11. Turning it on

**For everyone, from the first day of their step** (they correct wrong behaviour and send nothing new):
safety words, one accept only, files that follow their booking, checks judged on the right unit, a villa check-in that needs a manager's yes when money is owed or a serious fault is open, the screens.

**Behind one switch, off for every business:**
every message or alert that following a booking causes ("changed", "cancelled", "pick another driver"), clean-after jobs, daily jobs, the late list, late messages to guests, repeating service jobs, call lists after a fault. While it is off, these show on the screens only.

*   The switch is **Off** or **On from an arrival date**. Only bookings arriving on or after that date are touched, so a well-chosen date means one real booking at first. Work that belongs to a unit and not to a booking starts on that date.
*   Before turning on, HAIP shows what would start: "4 jobs, 0 messages". You confirm.
*   Turning it off stops new automatic work and leaves open jobs alone.
*   First Ratha with one trip, then Jade with one villa.

### What we cannot promise

*   Personal WhatsApp chats where the number is hidden are not checked for safety words, because HAIP cannot tell who is writing.
*   Safety words can miss a spelling or language the list does not know. The Emergency button and the call button stay on every Jolliday screen.
*   WhatsApp messages to a guest outside the 24-hour window need Meta-approved templates. Until then, late messages show in Jolliday only.
*   Staff without a phone page or WhatsApp permission cannot be alerted. The alerts screen names them.

## Alternatives Considered

| Question | Chosen | Other ways, and why not |
|---|---|---|
| How does the file learn that a booking changed? | One "follow" check after an edit and every 5 minutes | **Call it from every place that changes a booking:** six places today, and the next one added would be forgotten. **Listen to every database write:** instant, but hidden, hard to test, and it runs during calendar imports of hundreds of rows |
| Where do jobs live? | The existing `ops_jobs` | **The sales task list:** already has reminders, but mixes cleaners' work into the sales team's day and its numbers. **A new table:** repeats what exists |
| How are repeating jobs made? | On `ops_services` | **A separate routines table:** cleaner names, but two places that both mean "do this every month" |
| How is a repeated request handled in Jolliday? | Ask the guest | **Join by type always:** an AC fault and a broken tap are both "Something is broken". **Never join:** two people come for one fault |
| How do we find safety words? | A fixed list in code | **AI reads each message:** understands more, but can be slow, down or wrong at the worst moment. It may be added later as a second reader, never the only one |
| Refuse a booking change that clashes with crew? | Allow and warn | **Refuse:** the sales team cannot serve a guest because of a driver's plan |
| How is "repair needed" decided? | HAIP suggests, a manager books | **Open it by itself after three:** an AC fault, a tap and a lamp would open one false repair |
| Where are two caravans on one trip kept? | A short list on the trip, each entry naming its caravan | **A new table:** row security, filling and double writing for something that rarely happens |
| How does HAIP know what somebody was told? | Kept with the message | **A version number on every plan:** one more number to keep right everywhere, for two uses |
| How do we try it on one booking? | A start date | **A "trial" position with picked bookings:** a third state in every automatic part |
| When do we try it for real? | As soon as jobs work | **At the very end:** we would build three steps on guesses about how the team works |
| New app for staff? | WhatsApp and the staff page | **An app:** installs, logins and updates for people who change often |

## Open Questions

| Question | Needed from | Before |
|---|---|---|
| Driver SOP, Helper SOP, 45-page document | Owner | Before Ratha's checklists are filled in. Building can start without them |
| How does Jade's team work today: who cleans, who cooks, who meets the guest | Owner | Before Jade's checklists are filled in |
| Form C time limit, from the local FRRO (foreigners' office) | Owner | Go-live |

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Paths are inside the HAIP repository. `S/` = `backend/app/services/`, `E/` = `backend/app/api/v1/endpoints/`, `W/` = `backend/app/workers/tasks/`, `T/` = `backend/tests/`, `F/` = `frontend/src/`.

### Order

Each step is built, tested, reviewed by a new reviewer, shown to the owner on this Mac, and released by itself.

| Step | What the owner gets | New for guests and staff on the day of release | Database |
|---|---|---|---|
| 1 | Safety words on WhatsApp and Instagram (built, waiting for release) | Emergency alerts to staff | No |
| 2 | The eight approved screens, safety words in Jolliday. This is also the release of Jolliday | Nothing while Jolliday is off for a business, which is the default | 238 |
| 3 | Checklists (ready, return, inspection) and Maintenance screens with what HAIP already stores; the manager's yes at a villa check-in | A villa check-in with money owed or a serious fault asks for a reason | No |
| 4 | Files that follow their booking, one accept only, "Add request", the rules | Staff can add a request. No new messages | 239 |
| 5 | Jobs, clean after a guest, the late list, jobs on the staff page, Automatic work | Staff can finish jobs. Automatic ones only when switched on | No |
| 6 | **Real use:** one Ratha trip, then one Jade stay | The bookings from the chosen date | No |
| 7 | Daily jobs, repeating services, repair dates and call lists, late messages and corrections, Found items | Only when switched on | No |

Shift handover is not in a step until the owner answers. If the answer is "now", it joins step 7 and stores its note on the late-list request, so it needs no table.

Steps 1 to 5 are planned file by file here. Step 7 has its outcomes and proofs; its file list is written after the real trip, with its drawings, and approved then.

### Step 1: safety words

Built on branch `feat/safety-words`: `S/safety_watch.py`, `S/escalation_policy.py`, `W/safety.py`, the WhatsApp, Instagram and personal WhatsApp hooks, `T/test_safety_watch.py`.

### Step 2: the eight approved screens

The drawings are on this Mac in `~/.haip-tools/guest-app/.local-data/ops-drawings/`. The first task copies the eight pictures to `docs/designs/ops-screens/` in the repository. Each screen is compared with its picture at the same size before it counts as done.

| Screen | Picture | File in `F/app/dashboard/ops/` |
|---|---|---|
| Live requests | `OpsBoard.jpg` | `live/page.tsx` (create) |
| One request | `OpsRequest.jpg` | `live/[id]/page.tsx` (create) |
| Arrivals | `OpsToday.jpg` | `arrivals/page.tsx` (create) |
| Extras | `OpsExtras.jpg` | `extras/page.tsx` (create) |
| Map | `OpsMap.jpg` | `map/page.tsx` (modify: keeps every alert and "Approved detour") |
| Who gets alerted | `OpsAlerts.jpg` | `alerts/page.tsx` (create); `staff/alerts/page.tsx` (modify: second tab) |
| How we did | `OpsResults.jpg` | `results/page.tsx` (create) |
| Your guest app | `OpsSetup.jpg` | `guest-app/page.tsx` (create) |

| File | Change |
|---|---|
| Branch `feat/guest-app` | First: bring step 1 in, settle the overlaps in the shared files, run its tests again |
| `S/ops_portal.py`, `S/ops_requests.py`, `E/ops_portal.py` (modified already) | Facts the drawings need. Tests for them are still to be added |
| `S/safety_watch.py`, `S/ops_requests.py`, `E/guest_app.py` (modify) | Every Jolliday message goes through `safety_watch`, also when the request is refused or closed; the alert is saved before the refusal is sent. A match moves the request to the emergency order. "Not an emergency" lowers it in one tap, recorded |
| `E/booking_extras.py` (modify) | A service request typed by staff is read for safety words |
| `S/ops_alert_sender.py` and `ping_holder` in `S/ops_requests.py` (modify) | Links open `/dashboard/ops/live/<id>`. `F/app/dashboard/ops/requests/[id]/page.tsx` (create) sends the old address there |
| `F/lib/opsPortal.ts`, `F/components/ops/portal/` (create) | Types, countdown words, shared parts |
| `F/components/guest/GuestApp.tsx` (modify) | The real home page with sample data, for the preview |
| `F/components/layout/nav.ts`, `PageIcon.tsx`, `MobileHeader.tsx`, `F/components/ops/OpsNav.tsx`, `StaffTabs.tsx`, `F/lib/queryClient.ts` (modify) | The Operations area. Live data is never kept in the browser |
| `F/components/layout/nav.test.ts`, `builtInMenu.test.ts`, `builtInMenu.snapshot.json` (modify); `T/test_ops_portal.py`, `T/test_guest_app.py` (extend) | |

Left out of the drawings, because HAIP has no such information: water level, the nearest town, and an automatic phone call. Left out until step 7, because the button would do nothing: "Book service" on How we did, and "Book a service before the next trip" on one request.

### Step 3: checklists and maintenance with what exists

| File | Change |
|---|---|
| `F/app/dashboard/ops/checklists/page.tsx` (create) | Uses today's `/ops/pack/checklists/*`: add, reword, reorder, remove, "must be done", photo, one unit's own copy |
| `F/app/dashboard/ops/maintenance/page.tsx` (create), `fleet/page.tsx` (modify: leads there), `OpsNav.tsx` (modify) | One card per unit, also for villas: papers, faults, services by date, supplies |
| `backend/app/schemas/ops_fleet.py`, `S/ops_fleet_view.py` (modify) | Villa papers: fire safety, trade licence. A villa never sees km |
| `S/ops_trip_service.py`, `S/ops_stay_service.py` (modify) | Balance and deposit checked apart from the checklist. The payment line only shows the status |
| `backend/app/schemas/ops_files.py` (`CheckInIn`), `S/ops_stay_service.py`, `E/ops_stays.py`, `F/components/ops/StaySheets.tsx` (modify) | Money owed or a serious fault: the manager's yes with a reason, written on the timeline and in the audit log |
| `F/components/layout/nav.ts` and its three test files (modify); `T/test_ops_fleet.py`, `test_ops_stays.py`, `test_ops_files.py`, `test_ops_segment_packs.py` (extend) | |

### Step 4: the file follows the booking

| File | Change |
|---|---|
| `backend/alembic/versions/239_ops_follow.py` (create); `backend/app/models/ops.py`, `ops_files.py`, `ops_fleet.py`, `backend/app/schemas/ops_files.py` (modify) | Section 10, exactly. Can be undone |
| `S/ops_follow.py` (create) | Locks the file, compares, corrects, writes the timeline (also "not ready any more"), closes ended jobs, gives jobs their key, fills what is missing. The only code that cancels or reopens a file. Holds the one question "did this guest not arrive?" |
| `S/ops_trip_service.py`, `S/ops_stay_service.py`, `S/ops_return_check.py` (modify) | Checks read the newest checklist that was not cancelled. "Move the guest", "Change caravan", "Did not arrive". Every change locks the file |
| `S/ops_money.py` | `save_details` leaves out earlier caravans until there is one |
| `S/ops_trip_report.py`, `S/ops_money.py`, `S/ops_fleet_service.py`, `S/ops_photo_intake.py`, `S/gps_service.py` (modify) | Odometers include earlier caravans |
| `S/ops_stay_meals.py`, `S/ops_stay_photos.py`, `S/ops_guest_form.py`, `S/guest_addon_payments.py` (modify) | Lock the file before writing. Extras to deliver get their key |
| `S/ops_escalation_service.py` (modify) | Accept, fixed and "alert the next person" each succeed only from the state they expect. `first_promise_at` at the first accept |
| `S/guest_ops_tickets.py` (modify) | WhatsApp joins an open Jolliday request of the same kind. "Is it fixed?" is not sent for a request typed in while Jolliday is off |
| `S/ops_midstay_check.py`, `S/ops_review_request.py`, `S/ops_auto_messages.py`, `S/guest_app_messages.py`, `S/ops_form_c.py`, `S/staff_app.py`, `S/ops_portal.py`, `S/guest_ops_tickets.py`, `S/ops_metrics.py` (modify) | Leave out a guest who did not arrive. The review request also waits while a Jolliday request is open |
| `S/ops_portal.py`, `F/app/dashboard/ops/arrivals/page.tsx` (modify) | "Pick another driver" at the top; a cancelled booking's paid extra as "refund or keep"; save a new arrival time |
| `E/ops_portal.py` (modify), `F/components/ops/portal/AddRequest.tsx` (create) | "Add request", read for safety words. With only a unit it uses today's `POST /ops/items` |
| `E/ops_files.py`, `E/ops_portal.py` (modify) | A new small action saves only route and pickup: it does not accept the trip, change a price or tick a check. It, the new arrival time and "Add request" accept operations or booking editing. Amounts only with the booking permission |
| `E/ops.py`, `backend/app/schemas/ops.py`, `S/safety_watch.py`, `S/escalation_policy.py` (modify) | Read and save the rules. The screen for them comes in step 5; until then the defaults apply |
| `E/bookings.py`, `W/ops_files.py`, `backend/app/workers/celery_app.py`, `S/ops_today_service.py`, `S/ops_stay_today.py`, `W/sync_hostaway.py`, `W/sync_retalwise.py` (modify) | Follow after an edit and every 5 minutes. Hostaway's and RentalWise's words for "cancelled" become HAIP's |
| `backend/scripts/ops_roles_gain.py` (create) | Lists each business's own roles that gain one of the three actions. Read only |
| `backend/scripts/ops_way_back_list.py` (create) | Lists the bookings to handle by hand before going back. Read only |
| `S/dpdp_erasure_service.py` (modify) | Section 10, erasing |
| `F/components/ops/TripFile.tsx`, `StayFile.tsx`, `TripSheets.tsx`, `StaySheets.tsx`, `F/lib/ops.ts` (modify) | The new buttons, and hidden amounts |
| `T/test_ops_follow.py` (create); `T/test_ops_files.py`, `test_ops_stays.py`, `test_ops_escalation.py`, `test_ops_photo_intake.py`, `test_ops_fleet.py`, `test_ops_trip_report.py`, `test_ops_portal.py`, `test_migration_117_postgres.py`, `T/api/test_endpoint_access_unchanged.py` (extend) | |

### Step 5: jobs

| File | Change |
|---|---|
| `S/ops_jobs.py` (create) | List, add, give, finish, reopen, clean after a guest, the late list |
| `S/ops_switch.py` (create) | One question for every automatic part: "is it on, and is this from the start date?". Also the preview |
| `E/ops_jobs.py` (create), `backend/app/api/v1/router.py`, `E/ops.py`, `backend/app/schemas/ops.py` (modify) | Addresses for managers; the switch, owner only |
| `S/ops_pack_catalog.py`, `S/ops_pack_seed.py`, `backend/app/schemas/ops_packs.py` (modify) | The new "after" and "welcome" lists. Lists a business already has are not touched |
| `S/ops_escalation_service.py`, `S/ops_alert_sender.py` (modify) | The late list: one alert, no next person, no repeat, no fix time. Its link opens Jobs |
| `S/ops_trip_service.py`, `S/ops_stay_service.py`, `F/components/ops/TripSheets.tsx`, `StaySheets.tsx` (modify) | Welcome lines at send-off and check-in, kept as a `welcome` job. "Cleaned" above the ready list |
| `S/staff_app.py`, `E/guest_app.py`, `F/components/team/TeamApp.tsx` (modify) | Staff open a job, tick lines, add a photo. Own jobs only |
| `S/ops_photo_intake.py`, `S/ops_stay_photos.py`, `S/ops_stay_service.py` (modify) | A photo fills the right job and the reply says what is left |
| `W/ops_files.py`, `backend/app/workers/celery_app.py` (modify) | Opens cleans and checks for late jobs, every 5 minutes |
| `F/app/dashboard/ops/jobs/page.tsx`, `automatic/page.tsx` (create); `nav.ts` and its three test files (modify) | |
| `T/test_ops_jobs.py`, `T/test_ops_switch.py` (create); `T/test_guest_app.py`, `T/test_ops_segment_packs.py` and its fixture, `T/test_celery_task_routing.py` (extend) | |

### Step 7: outcomes, planned in detail after the real trip

| Outcome | Known today |
|---|---|
| Daily jobs | Section 4 says when, for whom and when due |
| Repeating services, repair dates, call lists, "Book a repair" | Section 6. Buttons on "How we did" and on one request |
| Late messages and new times | Section 2. Buttons on the staff page and in Jolliday, "Is this about ...?", joining by hand, "Ask the guest" |
| Corrections | Section 3. `wa_booking_messages` treats the same key as already sent, so a correction needs its own key. New wording for Meta |
| Found items | A filtered list of jobs |
| Example photo on a checklist line | Needs a new field and an upload in `schemas/ops_packs.py` and `E/ops_packs.py` |

`CLAUDE.md` is updated in every step, as the project rule asks.

### How each step is proved

**Every step:** its own tests on both databases used for testing, the business-separation tests, the frontend type check and tests, then a full walk through on this Mac as a manager, a staff member and a guest, on a computer and a phone size. A new reviewer checks the code, and another new one after the last fix.

| Step | Must be shown to work, each as its own test |
|---|---|
| 1 | "Is smoke allowed?" still gets its AI reply. "There is smoke in the caravan" with AI off alerts the manager and owners at 3 am, once. If the alert fails, the message is still saved |
| 2 | Each screen beside its picture. A request goes from Jolliday to accepted, on the way, fixed, "yes, fixed". A safety word alerts from a refused Jolliday message, a closed one and a service request. Every link in an alert opens a page. With Jolliday off, a guest gets nothing new |
| 3 | Removing the payment line does not let a caravan leave with a balance or without its deposit. A villa with money owed or a serious fault needs a reason, and it is recorded. A unit's own list changes only that unit, and open jobs keep their words. A villa never sees km |
| 4, booking changes | New dates move the cleaning days, finished ones stay. A booking cancelled mid-stay changes nothing until a button is pressed. A driver on two trips shows as a clash. Caravan A to B cannot leave on A's checks; back to A opens a fresh list. Changed after "ready" is not counted as ready. Cancelled closes; brought back reopens the same file. "Did not arrive" stops reviews, checks and Form C, and can be undone |
| 4, the rest | Two people accept at the same moment, one gets it. Extra km is right with two caravans. "Add request" with Jolliday off sends nothing. Each row of the table in section 8, allowed and refused. Amounts hidden. Erasing a guest works. Migration applied, undone, applied again. The first run sends zero messages. Older code, then the new code again: missing parts are filled. A finished ready list still lets the caravan leave, and its photos are still compared at return. A stay shortened and extended gets its cleaning day back. A double check-in tap leaves one set of cleaning jobs. The roles list and the way-back list are right |
| 5 | A guest leaves at 11, the next arrives at 2: one clean, due 1 pm, on the late list once. A second late job joins the same list. Editing the time opens no second clean. The last WhatsApp photo finishes the job. Two people finish together, one is recorded. "Cleaned" shows for that unit only. An alert that cannot be delivered, a decline and a missed fix time never move the late list to somebody else. Two swapped caravans get two cleans. Staff see only their own jobs. Off and On start exactly what the preview said, and nothing before the start date |
| 6 | A real trip and a real stay, start to finish, with the owner watching |
| 7 | One late message, one correction, none when Jolliday or the switch is off. A new time restarts the check and results still show it late. "Ask the guest" closes after 24 hours. Joining two requests keeps both histories. A service repeats by days or km, whichever comes first. The call list appears only after a manager confirms. A fault with a late repair stays off sale. A found item is matched and erased with the guest |

### If something goes wrong after release

*   **Automatic work:** turn the switch off. Automatic jobs and messages stop at once, the late list closes, open jobs stay. Do this first before going back from step 5 to step 4; the older code simply does not show the new kinds of jobs. This does not undo the screens or the manager's yes.
*   **Going back to older code:** the server updates its database each time it starts, and stops if the database is newer than the code. So for steps 2 and 4 a "way back" version is made before release: the older code, the new migration files, and the one change that lets it read a trip with an earlier caravan. It is started on a copy of the new database, one ordinary trip is taken from send-off to return on it, and then the new code is started again. Without that proof the step is not released.
*   **What older code would get wrong:** a caravan changed before leaving, a caravan changed on the road (km), and a guest who did not arrive. Before going back, HAIP prints the list of those bookings so the manager handles them by hand. The list is tested too.
*   **Undoing 239 itself** is the last resort, after a backup. It only removes the added columns and the two rules.
*   **Too many no-booking alerts:** the setting comes with the Automatic work screen in step 5. Before that, step 1 is taken back by itself. Alerts for guests with a booking cannot be turned off.

### Needed from the owner, and when

| What | Before |
|---|---|
| Drawings approved: Checklists and Maintenance | Step 3 |
| Drawings approved: Jobs and Automatic work, "Add request" | Step 5; "Add request" step 4 |
| Shift handover: now or with the first hotel | Step 7 |
| Ratha's SOP files, Jade's team roles | Step 6 |
| Someone who speaks Hindi and Kannada to check the safety words | Any time; English works without them |
| Meta's approval of the new message wording | Step 7 going live |

*Drafted with EGM*
