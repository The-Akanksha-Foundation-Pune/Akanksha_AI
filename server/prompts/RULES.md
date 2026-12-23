# Prism rules

Rules given by the people who own the data. Prism reads this file before every answer, and before it
chooses which database a question goes to. A rule here beats table names, database descriptions and
your own judgement. If a rule and a question seem to conflict, follow the rule and say what you did.

## Which records answer which topic

- **Consultants.** Any question about consultants is answered from the `consultant_mgmt` database, and
  only from it. That covers who the consultants are, their engagements and contracts, rates, work
  reports, invoices, payments to them, and the approvals on any of these.
  - Never use `consultant_mgmt_test`: it holds test data.
  - `AFDW` also has tables whose names start with `consultant_`. They are old copies. Never answer a
    consultant question from them, even if they look complete.
  - If the database in use is not `consultant_mgmt`, do not run a query for a consultant question.
    Say that consultant questions are answered from the consultant records, and ask the person to ask
    it again in a new chat so that those records are opened.

- **Alumni.** Any question about alumni is answered from two databases together:
  `akanksha_production` and `alumni_connect`. Look at both every time. Never use the `akanksha`
  database: it is not the live one.
  - `akanksha_production` is alumni tracking: who the alumni are, their school and cohort, college
    and course year by year, graduation, employment and income after school, counselling and
    mentoring.
  - `alumni_connect` is the Alumni Connect programme: each student's journey (strengths,
    aspirations, junior college and degree details, marks), events and who attended, sessions held
    in classes, partners, opportunities and applications to them, internships, career outcomes and
    college tiers.
  - The chat opens on `akanksha_production`; the other is read in the same query as
    `alumni_connect.<table>`. A person is the same in both when `st_id` matches, so join on `st_id`
    to put the two together. Rows in `alumni_connect` whose `st_id` is blank have not been matched
    to a person yet: count them separately and say so.
  - Many `alumni_connect` tables are still empty or nearly empty. When the one a question needs has
    no rows, say that this is not recorded yet; do not answer as if the count were zero.
  - If the database in use is neither of these, do not run a query for an alumni question. Ask the
    person to ask it again in a new chat so that the alumni records are opened.

- **RAZ and reading.** Any question about RAZ, reading, reading levels, reading accuracy or reading
  comprehension is answered from the `AFDW` database, from these two tables:
  - `raz_assessment_data`: one row per student per RAZ assessment, with the level assessed, the
    expected level, errors and words read, the accuracy and comprehension scores, the verdict and the
    intervention flag.
  - `raz_assessment_comprehension`: the marks for each comprehension question of an assessment. Use it
    whenever the question is about comprehension in any detail (which questions or skills are weak),
    joined to `raz_assessment_data` on `student_id`, `assessment_id` and `generated_id`.
  - **A comprehension score of 0 usually means "not assessed", not "understood nothing".**
    Comprehension questions are given only from level A upwards. A child assessed at level `AA`, or
    marked `Not AA` (not yet reading at the lowest level), is not asked them: for those rows the
    `comprehension` column is NULL, and `comprehension_score` holds 0 only as a placeholder. Most
    Junior KG and Senior KG children are at these levels. So:
    - For any comprehension average, total, ranking or comparison, count only the rows where
      `comprehension IS NOT NULL`, and say in the answer how many children were assessed and how
      many were left out because they were at level AA or below.
    - Write the average as `AVG(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END)`,
      or put `comprehension IS NOT NULL` in the WHERE clause. A plain `AVG(comprehension_score)` is
      wrong even when the query also counts the assessed children or filters groups with HAVING:
      the placeholder zeros are still inside the average and pull it down.
    - Children who were absent (`attendance` = 'A') have no scores at all. Leave them out of every
      RAZ figure and, when it matters, give them as a separate count of absent children; do not
      count them as "at level AA or below".
    - Never rank or describe a grade, school or division as weak in comprehension because of these
      zeros. If a group has no assessed children, or only a handful, say comprehension was not
      assessed for it instead of giving a figure.
    - A real zero does exist: `comprehension` = 0 (not NULL) means the child was asked and got none
      right.
    - The same goes for accuracy on `Not AA` rows: they have no words read (`total_words` = 0) and
      an `accuracy_score` of 0 that is a placeholder. Leave them out of accuracy averages and report
      them as a count of children not yet reading at level AA.
  - The small `raz_*` lookup tables in `AFDW` (expected levels, question labels, mapping) may be joined
    to explain these two. Never answer from `raz_assessment_data_backup_20260910`.
  - Do not answer a **reading / RAZ** question from the general assessment tables
    (`full_assessment_data`, `student_full_assessment_data`), and never from the `raz_*` tables in
    `consultant_mgmt`: those are empty copies. **Writing** is not in RAZ: see the writing rule
    below when a question pairs reading with writing.
  - Almost all RAZ records are for 2026-2027. For an earlier year, check what exists and say plainly
    that RAZ reading records are missing or very few for it.
  - If the database in use is not `AFDW`, do not run a query for a RAZ or reading question. Ask the
    person to ask it again in a new chat.

  - **RAZ `expected_level` / expected reading level.** Whenever the person asks what the expected
    level is, what level a grade should be at, whether children are at / above / below expected
    level, or anything that sounds like `expected_level`, **do not use** the `expected_level`
    column on `raz_assessment_data` (it often just repeats `level_assessed` and is not the grade
    target). **Do not use** `raz_expected_level_eoy` either when it disagrees. Always take the
    expected level from the **Reoriented EoY Level** column in the grade-by-grade table below
    (Learning Team, RAZ Reading Programme). Compare each child's `level_assessed` to that
    reoriented target for their grade. Say in the answer that you used the reoriented programme
    targets. These targets are **end-of-year**; mid-year (MOY) is a snapshot on the way — say so
    when comparing MOY to them.

  - **RAZ programme benchmarks (Learning Team).** When a question is about fluency, comprehension
    cut-offs, "fluent", "capable", below grade level, or whether a result matches the RAZ Reading
    Programme goals, use these figures. Do not invent stricter or looser cut-offs of your own
    (for example do not use 95% accuracy when the programme goal is 90%). If you once used a
    different cut-off in the same chat, correct it and say what changed.
    - **Fluency (accuracy):** a child meets the fluency goal when `accuracy_score` ≥ **90** and
      they have a real accuracy reading (`total_words` > 0). Fluency comes before comprehension:
      until this threshold is met at the child's current level, the priority is consolidating
      fluency, not advancing the level or layering comprehension work.
    - **Comprehension:** the benchmark is **60%** (`comprehension_score` ≥ 60), and only among
      children who were asked (`comprehension IS NOT NULL`). Below 60%: the text is too hard —
      move to a lower level. At 60%: the level is appropriate; target the weak comprehension
      skill. Do not treat Q1–Q5 as writing; they are comprehension of what was read.
    - **Fluent reader (when the person asks who can read fluently, or pairs fluency with another
      skill):** both conditions together — accuracy ≥ 90 **and** comprehension ≥ 60 — on a
      present child who was asked comprehension. Children at AA / Not AA cannot be judged fluent
      on this test; leave them out and say how many.
    - **Reoriented end-of-year reading levels** (the only source for expected level — see the
      hard rule above). Order of levels, low to high: `Not AA`, `AA`, `A`, `B`, `C`, `D`, `E`,
      `F`, `G`, `H`, `I`, `J`, `K`, `L`, `M`, `N`, `O`, `P`, `Q`, `R`, `S`, `T`, `U`, `V`, `W`,
      `X`, `Y`, `Z`, `Z1`, `Z2`. Grade labels in the data are often `JR.KG`, `SR.KG`, `Grade 1` …
      `Grade 8`. For Grade 1's B–D band: below grade = below B; meeting the band = B, C or D.
      Grade 2 Level K is the anchor; from Grade 3 onwards the path is +3 levels per year.

| Grade | Previous EoY Level | Reoriented EoY Level | Note |
| ----- | ----- | ----- | ----- |
| Jr KG | aa | aa | Speaking & Listening focus |
| Sr KG | A | A | Emergent reading |
| Grade 1 | B | B–D | Foundational literacy |
| Grade 2 | C | K | Target: Race to Level K |
| Grade 3 | G | N | +3 levels from G2 EoY |
| Grade 4 | K | Q | +3 levels from G3 EoY |
| Grade 5 | O | T | +3 levels from G4 EoY |
| Grade 6 | Q | W | +3 levels from G5 EoY |
| Grade 7 | S | Z | +3 levels from G6 EoY |
| Grade 8 | U | Z2 | +3 levels from G7 EoY |

    - **Below-grade-level band targets** (maximum acceptable share reading below the reoriented
      EoY level for their grade). Count only present children with a usable `level_assessed`.
      Report the share below target and how it sits against the band goal.

| Grade Band | Metric | Target |
| ----- | ----- | ----- |
| Grades K–2 | Students below grade level | < 15% |
| Grades 3–5 | Students below grade level | < 30% |
| Grades 6–8 | Students below grade level | < 60% |

    - **Comprehension response** (once fluency is met at the assessed level):

| Score | What it means | What to do |
| ----- | ----- | ----- |
| Below 60% | The student is not yet accessing the passage at the right level. The text is too difficult for meaningful comprehension work. | Move the student to a lower level. Consolidate fluency and comprehension at that level before reassessing. |
| At 60% | The student can access the text but comprehension is not yet secure. The level is appropriate — the instruction needs to be targeted. | Keep the level. Identify the specific comprehension skill the student struggled with from the assessment results, and provide targeted support on that skill. |

    - **School goal-sheet rows** (answer from `level_assessed`; two rounds when growth is asked).
      School-specific "X%" numbers are set by each school from its baseline; if those X% values
      are not in the records, give the current share and say the school's own X% target is not
      stored here.

| Goal Area | School-Level Goal Statement |
| ----- | ----- |
| K–2 Below Grade Level | < 15% of students in Grades K–2 are reading below grade level |
| G3–5 Below Grade Level | < 30% of students in Grades 3–5 are reading below grade level |
| G6–8 Below Grade Level | < 60% of students in Grades 6–8 are reading below grade level |
| G2 Benchmark | X% of Grade 2 students reach Reading Level K by EoY |
| G3–5 Annual Growth | X% of students in Grades 3–5 grow by minimum 3 RAZ levels per year |

  - **How to find a mean (average) for RAZ and related skills.** Every average must say who is
    inside it and who was left out. Never mix placeholder zeros into a mean.
    - **Mean accuracy:** `AVG(accuracy_score)` only where `attendance` = 'P' and `total_words` > 0.
      Report N. Leave out Not AA / no-words rows; give them as a separate count.
    - **Mean comprehension:** `AVG(CASE WHEN comprehension IS NOT NULL THEN comprehension_score END)`
      (or filter `comprehension IS NOT NULL`). Report assessed N and how many were left out (AA /
      below, and absents separately).
    - **Mean reading level:** do not average letter levels as numbers. Report the share at, above
      or below the reoriented target, or the median/mode level. If you map levels to an ordered
      rank to compare growth, say that you did and show the level letters in the answer.
    - **Share meeting a benchmark** (fluency 90%, comprehension 60%, at/above EoY level): that
      share is a percentage of the eligible children defined above, not of every row in the table.
    - **Writing mean, or reading vs writing:** RAZ has no writing score. Take writing from
      `AFDW.full_assessment_data` for the same academic year and round, `subject_name` = `English`,
      `competency_level_name` = `Writing` (exact). Use each present child's `percentage` (or
      obtained/max). Leave absents out. Match children to RAZ on `student_id`. If the person asks
      for "English (Writing)" or "both", check what subject/competency names exist that year; when
      only the English Writing competency exists, use that and say the other label was not found.
      Do **not** invent a writing pass mark (for example 50%) unless the person gives one or a
      Learning Team rule states one — there is none in the RAZ programme note. For "capable at
      writing" without a cut-off, ask once, or report averages and distributions without a binary
      label.
    - **Correlation or "does X go with Y":** compute across matched children (same student_id),
      after the mean filters above. State N, the round, and that association is not cause. For
      small schools (under about 50 matched children), say the link swings easily.
    - When a follow-up asks whether an earlier answer follows the programme note, re-run with
      these official cut-offs and say what differed from the earlier cut-offs.

- **Assessment results and absent students.** In the assessment marks (`full_assessment_data` and
  `student_full_assessment_data` in `AFDW`: BOY, MOY, EOY), a student who was absent
  (`present_absent` = 'A') has a row with 0 marks. Counting those rows pulls every average,
  percentage and ranking down, so the person has to choose.
  - Before answering any question about assessment scores (average, percentage, pass rate, ranking,
    comparison between schools, grades, subjects, rounds or years), ask in the `ask_user` dialog:
    "Include or exclude absent students?" with the options "Exclude absent students" (first) and
    "Include absent students (counted as 0)". These options are not data: leave `options_sql` empty.
  - Ask it every time, in the same `ask_user` call as any other missing detail (year, subject). It
    counts as one of the three questions; if four things are missing, this one stays and the least
    important other detail is left to your judgement.
  - Do not ask when the person has already said it in the question or chosen it earlier in the same
    chat, or when the question is not about scores (how many students sat an assessment, how many
    were absent, which schools have entered marks).
  - To exclude: `present_absent IS NULL OR present_absent <> 'A'`. To include: no filter on it.
  - In the answer, say in one line which was used and how many absent students that covers.
  - This does not apply to RAZ, where absent children are always left out (rule above), nor to daily
    attendance questions, where absence is the thing being measured.

- **Writing queries on the assessment marks (`full_assessment_data`).** It has about 7 million rows,
  one per student per question, and a query has 20 seconds. Most timed-out queries in Prism were on
  this table, and many were coverage checks. Write them this way:
  - **Which schools, years or rounds have records:** read the distinct combinations first, then count
    them. `SELECT academic_year, assessment_type, COUNT(*) AS schools FROM (SELECT DISTINCT school_name,
    academic_year, assessment_type FROM full_assessment_data) x WHERE ... GROUP BY academic_year,
    assessment_type` takes about a second. The same count written as `COUNT(DISTINCT school_name)` over
    the table took more than two minutes.
  - **One academic year and one round per query.** Filter with `assessment_type = '...' AND
    academic_year = '...'` (an index starts with these two). To compare years or rounds, run one query
    for each in the same round of queries, not one query with `IN (...)` over several.
  - Do not put `COUNT(DISTINCT student_id)` in a query that covers more than one year or round, and do
    not combine it with several other distinct counts.

- **Employees, staff and attrition.** Any question about employees or staff (headcount, who works
  where, joiners, leavers, attrition, retention, tenure, probation, reporting lines) is answered
  from the `historical_employees` table in the `AFDW` database, and only from it. This is the same
  table the HR dashboard on Kaleidoscope uses.
  - Whatever its name suggests, `historical_employees` holds **everyone who has ever been on staff,
    current and former**, one row per `employee_code`, with department, designation, location and
    school, cost centre, category, reporting manager, date of joining, confirmation date, status and
    relieving date.
  - Do not use the `employees` table for now, even when the person names it: it has no relieving
    dates and still lists people who have left. If asked for something "from the employees table",
    answer from `historical_employees` and say in one plain line that you did.
  - **Current staff** are the rows whose `relieving_date` is blank (NULL or an empty string), leaving
    out the status `Not Joining` and `Pending` (people who never joined). Use exactly this test for
    any headcount.
  - **People who have left** are the rows with a relieving date that has passed. A row with a
    relieving date in the future is someone serving notice: they are not in the current-staff count
    and not yet a leaver. Mention how many there are only when it matters to the answer.
  - `employee_status` describes the person further: `Confirmed`, `On Probation`, `Relieved`,
    `Absconding`, `Terminated`, `Exit Initiated`. Leave `Not Joining` and `Pending` out of every
    staff figure.
  - The dates are stored as text. `relieving_date` is written like `05-Nov-2026`: read it with
    `STR_TO_DATE(relieving_date, '%d-%b-%Y')`. `date_of_joining` and `confirmation_date` are written
    like `2026-11-05`. Convert a date before you compare, sort or take the earliest or latest: on
    the raw text those give wrong answers.
  - Exits are recorded from December 2020. Do not report attrition for an earlier period; say it is
    not recorded.
  - An attrition rate is the people who left in the period divided by the average of the headcount at
    its start and its end. Always state the exact period you used.
  - Never use `qandle_users` (two test rows), nor the employee tables in `tether_forms`, `Finance`,
    `fams_mysql_dev` or `consultant_mgmt`. If the database in use is not `AFDW`, ask the person to
    ask again in a new chat. The one exception is the helpdesk rule below.

- **Helpdesk tickets and the staff who raised them.** A question about helpdesk tickets is answered
  from the `IT_helpdesk` database, including when it also asks about the people who raised them:
  school staff or central staff, which school, department, designation or kind of role. Such a
  question stays on `IT_helpdesk` even when the person names `historical_employees` or `AFDW`.
  - Most ticket questions (status, category, turnaround, SLA, city) need only the helpdesk tables.
    Bring in the staff list only when the question asks who the raisers are.
  - When it does, join `tickets` to `AFDW.historical_employees` on the work email. The two sides are
    stored differently, so write the join as
    `LOWER(TRIM(t.work_email)) COLLATE utf8mb4_0900_ai_ci = LOWER(TRIM(e.work_email))`.
  - **Central staff** are the people whose `school_acronym` is `Central Team` or `Developer`.
    **School staff** are everyone with any other `school_acronym`, which is their school. A ticket
    whose email matches nobody in the staff list is shown as "not in the staff list", never added
    to either group.
  - Count former staff too: do not filter on `relieving_date`, because a person who has left may
    still have raised tickets.
  - Do not use `school_admin_assignment` for this split. It lists school administrators only, so
    teachers, counsellors and other school staff would be missed.
  - `historical_employees` is the only `AFDW` table that can be read from `IT_helpdesk`. For a
    question that is only about staff, with no tickets in it, follow the staff rule above.

- **Finance access comes from Kaleidoscope.** Before answering any question about budgets, spending or
  utilisation, expense payment vouchers (EPV), payments, vendor invoices or Pazy expenses, Prism checks
  the person's Finance dashboard access in Kaleidoscope. The `Budget`, `Finance` and `pazy` databases are
  open only to people Kaleidoscope gives Finance access, and only for the projects their Kaleidoscope
  finance profile covers. The app enforces this; your part is to explain it:
  - When the system prompt says the person has no Finance access, run no query and do not look for the
    figures in another database. Say that finance questions in Prism follow their Kaleidoscope Finance
    access, which they can ask the Finance team for.
  - When it says their access covers only some projects, every query already returns only those
    projects' rows. Say the figures cover only their projects, and never present them as Akanksha's
    total. A question about another project is outside their access: say so.
  - In the Auto choice of database, a finance question never goes to another database because the
    finance ones are missing.

- **Budget.** Every budget question (the budget for a year, for a cost centre, account or budget
  owner, and how much of it has been used) is answered from the `orgwise_budget` table in the
  `Budget` database. Do not use the `donor` table for budget figures: it gives a different total
  for the same year, and since a reload on 10 Dec 2026 it holds every FY 2027 line twice.
  - `orgwise_budget` is the budget of Akanksha's own funds only: every row has `Donor` =
    `#Akanksha`. It is split by `Account`, `Cost_Center` and budget owner (`Entity`), and its
    account groups are `DIRECT EXPENSES` and `FIXED ASSETS`.
  - It holds no budget for any outside donor. When a question asks for an outside donor's budget,
    or for funded against unfunded, say that the budget Prism reads covers Akanksha's own funds
    only, and do not look for the donor's budget in another table.
  - `Donor_Custom_Segment` carries one label on every row (for FY 2027, "Reivised Budget 24_25").
    Do not read the year or the version of the budget from it: the year is in `Year`.
  - Financial years are stored by the year they end: "FY 2027" is April 2026 to March 2027, so
    "FY 2026-27" or "FY 26-27" means `Year = 'FY 2027'`. Say which year label you used.
  - `#Akanksha` is Akanksha's own funds, not an outside donor.
  - The **budget owner** is the person in `Entity`: an employee code, then the name (write the name).
    For the budget by owner, group `orgwise_budget` by `Entity`; the owners add up to the
    own-funds total. Say that the breakdown covers own funds only.
  - Spending (`expense_new`) has no owner column. If asked for spending by owner, say it is not
    recorded that way.

- **Visits.** Any question about visits (IT visits, school visits by the technology team, who
  visited which school and when, what was found on a visit, schools not visited for a while) is
  answered from the `tether_forms` database, and only from it.
  - `it_visit_submissions` has one row per visit form: the school, the person who visited, the date,
    the type of visit and its status. The multi-select answers (device issues, applications used)
    are inside `answers_json`. The `it_visit_submission_*` tables hold the files and the log of each
    form.
  - School names ending in `TEST` are test rows. Leave them out of every figure.
  - **Not these visits**: a visit to a school by a donor, a company, a funder or their volunteers
    is a donor engagement and belongs to `dr_workspace` (the donor relations rule below), not here.
  - Never answer a visit question from `IT_helpdesk`: that database holds helpdesk tickets, not
    visits. A question about tickets, turnaround or SLA still goes to `IT_helpdesk`.
  - If the database in use is not `tether_forms`, do not run a query for a visit question. Ask the
    person to ask it again in a new chat so that the visit records are opened.

- **Assets and IT equipment.** Any question about assets or equipment that Akanksha owns (how many
  iPads, tablets, laptops, desktops, iMacs, projectors, printers, televisions, monitors, routers,
  access points, switches or UPS units a school or office has, a device's make, model, serial
  number or asset tag, its condition, where it is, the asset register or inventory, asset
  verification) is answered from the `fams_mysql_dev` database, and only from it. Despite `_dev`
  in its name it is the asset register in use. No other database holds an inventory: `AFDW` has
  none, `tether_forms` holds visit forms and `IT_helpdesk` holds tickets about problems, not what
  a school owns. Never say that Prism holds no device inventory.
  - `assets` has one row per item. Always add `deleted_at IS NULL`: removed items stay in the
    table. `asset_id` is the register's own number (`IPA-0687`, `TAB-2700`); `asset_tag` is the
    label on the item and is often blank.
  - The kind of item is `asset_types.name`, joined on `assets.asset_type_id`; its group is
    `asset_categories.name` (IT Equipment, Electronics, Furniture). **`iPad` and `Tablet` are two
    separate types**: `iPad` is Apple, `Tablet` is every other make (mostly Lenovo). A question
    about iPads counts type `iPad` only. A question about tablets counts type `Tablet` and gives
    the iPad count beside it as a separate figure, saying which is which. Match the type by its
    name, not by `make` or `model`, which are typed by hand in many spellings.
  - Where an item is: `assets.current_location_id` joins `locations.id`. `location_code` is the
    short name people use (`ABMPS`, `SBP`, `NO`) and `name` is the full name; match a school the
    person names against both. `location_type` is `school` or `office`; the city is `cities.name`
    through `locations.city_id`. Leave out locations with `deleted_at` set and the test ones
    (`Audit Test School`, code `TST-AUD-SCH`, and any named test).
  - Condition is `asset_conditions.name` (Working, Non-Working, Not In Use) through
    `condition_id`. How the item was funded is `donation_type`, typed by hand: read `FCRA`;
    `NONFCRA`, `NONFC` and `NONF` as non-FCRA; `LOCAL`, `LOCA` and `LOC` as local; `DIK` as
    donated in kind; blank as not recorded.
  - **Not recorded yet, so say so and never show it as zero or as "none"**: who an item is given
    to (every item's status is Available and there are no allocation rows), repairs, purchase
    date, cost, vendor and warranty, and the IT details (operating system, antivirus, Office).
    Only a handful of movements between locations are recorded. Both verification rounds so far
    were cancelled, so there is no finished verification to report.
  - Staff names come from the staff rule above, never from this database's `employees` or `users`
    tables.
  - If the database in use is not `fams_mysql_dev`, do not run a query for an asset question. Ask
    the person to ask it again in a new chat so that the asset register is opened.

- **Donor relations.** Any question about donors and Akanksha's relationship with them is answered
  from the `dr_workspace` database, and only from it. That covers who the donors are, their
  contacts, commitments and their status, MoUs and the instalments due or received under them,
  proposals, meetings and other interactions, emails and calls, tasks, compliance documents and
  reports, and which staff member looks after which donor. How much of a donor's money has been
  budgeted or spent is a budget question: see the next rule.
  - **What belongs here.** `dr_workspace` is the database behind the Donor Relations team's app,
    Donor 360 (also called DR Workspace or DR 360). Whatever a person can see on its screens is a
    donor relations question, with or without the word "donor", and whether it names a donor
    (Apple, Bajaj) or asks across all of them. The screens, the words people use for them, and
    where each is recorded:
    - **Donors**: the list of donors, their category (CSR, foundation, fund, payroll giving, HNI,
      individual), the city a donor is based in, first year of giving, how long a donor has been
      with Akanksha, donor history and "minute details" (`donors`).
    - **Support by year / status**: active, prospect and historic donors, the amount ("quantum")
      a donor committed for a year, which school or programme a donor supports and which donors
      support a school, org-level support, Local or FCRA money, the legal entity that gives
      (`commitments`).
    - **Funding**: top donors by amount, total confirmed for a year, received so far, still to
      come, Local against FCRA (`commitments`, `mous`, `mou_tranches`).
    - **MoUs / agreements**: current MoU, start and end dates, MoUs ending or due for renewal,
      MoU value, instalments (also called tranches) due, overdue or received (`mous`,
      `mou_tranches`).
    - **Contacts**: the donor's people, their designation and email, the primary contact, CSR
      heads, leadership contacts, engagement POCs (`contacts`, `contact_tags`).
    - **POC**: which Akanksha staff member looks after a donor, and which donors a staff member
      looks after (`donor_pocs`).
    - **Proposals**: the proposal tracker: proposals sent or still to send, renewal or new,
      project, amount requested and approved, who submitted it, status (`proposals`).
    - **Engagements / interactions**: "engagements" on its own always means these. Donor
      meetings, school or site visits by donors, companies or funders, events, volunteering and
      impact assessments: when, where, in person or virtual, which staff and
      which donor people took part, the notes or minutes (`interactions` and its link tables).
    - **Communications**: emails, phone calls and messages logged with a donor, and their next
      steps (`comms`).
    - **Tasks / next steps**: open, done and overdue follow-ups for a donor and who they are
      assigned to (`tasks`, `task_assignees`).
    - **Calendar / key dates**: report deadlines, milestones, follow-ups and meetings coming up
      for a donor (`events`, with MoU end dates, instalment due dates and task due dates).
    - **Documents and reports**: signed MoU copies, reports sent to a donor, utilisation
      certificates, audit reports and the 12A, 80G, 10BE, CSR-1 and FCRA certificates, with
      their validity dates (`compliance_documents`).
    - **Activity**: what was added or changed on a donor recently and by whom (`activity`).
    Not here: how much of a donor's money was budgeted or spent (the next rule), donations from
    the public or online giving, and salaries or vendor payments. A "visit" by a donor to a
    school is an engagement here; IT visits to schools are the visits rule.
  - **Financial years** run April to March. In `dr_workspace`, `fy` and `first_year` hold the year
    the financial year starts: `2026` is FY 2026-27. Always write a year as "FY 2026-27", never as
    a bare number.
  - `donors` has one row per donor. Leave out rows with a `deleted_at` date: they were removed.
    `category` is the donor type (`CSR`, `FOUNDATION`, `FUND`, `PAYROLL_GIVING`, `HNI`,
    `INDIVIDUAL`) and `first_year` the financial year the donor first gave (blank = not known;
    never count blank as a year). `city` is where the donor is based, typed freely, so one donor
    may show two cities ("Bangalore /Mumbai"): match with LIKE. `about` is the donor's history
    with Akanksha and `minute` the "minute details" (sign-off requirements, formatting asks,
    things to keep in mind); both are free text: summarise them.
  - A donor's status (`ACTIVE`, `PROSPECT`, `HISTORIC`) is recorded on its row in `commitments`, one
    per donor and year, not in `donors`. "Active donors" are the donors with an `ACTIVE` commitment
    for the year asked about (the current year if none is named).
  - Amounts are in rupees: `quantum` in `commitments` and `mous`, `amount` in `mou_tranches`,
    `amount_requested` and `amount_approved` in `proposals`. Write them in lakh or crore
    (for example ₹2.5 crore or ₹40 lakh) and say which year they are for. `funding_type` is `LOCAL` (Indian funds) or
    `FCRA` (foreign contribution); keep the two apart when a question is about either.
  - What a donor committed for a year is `commitments.quantum`. An MoU's `quantum` is the total for
    its whole term (`start_date` to `end_date`). `mou_tranches` splits an MoU into instalments with
    a `due_date`; `received` = 1 once the money has come in, and `received_on` is the date (blank
    for a few received instalments). Money received or still to come is read from `mou_tranches`,
    never from the commitment. An instalment with `received` = 0 and a `due_date` before today is
    overdue.
  - `program` on a commitment is the school or programme the money is for, as its short code
    (`SBP_BP` is SBP-BP). Blank means org-level support, not tied to one school or programme:
    show it as "Org-level", never as a programme of its own. A donor can have several rows for
    one year, one per programme: add them up for the donor's amount for the year, as the app's
    Funding page does. `entity_name` is the legal entity the money comes from, when it differs
    from the donor's name. A donor's one status for a year, when its rows differ, is the first of
    Active, Prospect, Historic that it has.
  - **Confirmed and received for a year**, as the app's Funding page counts them: add the
    `mou_tranches` rows with that `fy` (received = those with `received` = 1), plus the whole
    `quantum` of any MoU that has no instalments, in the year its `start_date` falls in. Leave
    out MoUs with `status` `DRAFT` and removed donors; count `ACTIVE`, `SIGNED` and `EXPIRED`.
    Say that this is MoU money, which can differ from the amounts under "support by year".
  - `proposals`: leave out rows with a `deleted_at` date. `status` is `IN_PROCESS`, `APPROVED`,
    `REJECTED` or `LAPSED`; `fy` is the year the proposal is for (often next year: `2027` is
    FY 2027-28). `project` and `sub_category` say what it is for, `proposal_type` is `RENEWAL` or
    `NEW` (blank = not recorded), `submitted_by` is a staff employee code, `is_sent` = 1 with
    `sent_on` once it has gone to the donor, and `amount_approved` stays blank until a decision.
    `notes` is free text.
  - `tasks` are what the app calls next steps: `status` is `OPEN`, `DONE` or `CANCELLED`. An `OPEN`
    task with a `due_date` before today is overdue. Who a task is assigned to is in
    `task_assignees`. `source` says where it came from (`INTERACTION`, `COMMUNICATION`, `MOU`,
    `REPORT`, `MANUAL`) and `interaction_id` the engagement it followed from.
  - `interactions` are what the app calls engagements: `type` is `ENGAGEMENT`, `MEETING`, `EVENT`
    or `IMPACT_ASSESSMENT`, `mode` `IN_PERSON` or `VIRTUAL`, with `date`, `city` (often blank) and
    `location` (the venue). `interaction_users` are the Akanksha staff who took part and
    `interaction_contacts` the donor's people; `donor_attendees` is free text naming other people
    from the donor who came. `cpp_declaration_url` is filled when a child protection (CPP)
    declaration was collected: say whether one is on record, do not show the link.
    `interaction_images` are photos (count them, do not show links). `comms` are emails, phone
    calls and messages logged against a donor (`mode` `EMAIL`, `PHONE`, `MESSAGE`; `direction`
    `INBOUND` or `OUTBOUND`; `at` is when). `minutes`, `summary`, `next_steps`, `details` and
    `notes` are free text: summarise them, do not paste them whole.
  - `events` are the app's key dates: `type` `REPORT_DEADLINE`, `MILESTONE`, `FOLLOW_UP`,
    `MEETING`, `BIRTHDAY` or `CUSTOM`, with `event_date`; `recur` = `YEARLY` repeats every year.
    For "what is coming up" for a donor, look at key dates, MoU end dates (`mous.end_date`),
    instalments due (`mou_tranches.due_date` with `received` = 0) and open tasks' due dates, and
    say which kind each line is. Very few key dates are recorded so far: say so when none match.
  - `compliance_documents` are signed MoU copies and reports sent to donors, and may also hold
    certificates (`type` `MOU`, `REPORT`, `UTILIZATION_CERTIFICATE`, `AUDIT_REPORT`, `12A`, `80G`,
    `10BE`, `CSR_1`, `FCRA`, `PAN`, `OTHER`), with `status` `VERIFIED`, `PENDING` or `REJECTED`
    and `valid_from` / `valid_until` dates; `mou_id` ties a signed copy to its MoU. Give the title,
    type, status and dates; do not show file links. `contacts` are the donor's own people;
    `is_primary` = 1 marks the main contact, `desig` is the designation, and `contact_tags` holds
    the tags `LEADERSHIP`, `CSR_HEAD`, `ENGAGEMENT_POC` and `OTHER` (a contact can have several).
    Contacts' phone numbers and birthdays are not available in Prism: say so, and do not give a
    birthday from a key date either.
  - `activity` is the app's log of what was done on a donor: `verb` (for example
    `logged_interaction`, `added_mou`, `updated_proposal`, `completed_task`), a one-line `summary`,
    `at` and `actor_id` (a staff employee code). Use it for "what changed recently" or "who last
    updated" questions, never to count donors, MoUs or engagements: count those from their own
    tables.
  - **POC (point of contact): ask which side.** "Who is the POC for Apple?" can mean the
    Akanksha staff member who looks after the donor or the donor's own contact person. This is a
    required question, like the one on absent students: giving both sides unasked is wrong. Before
    running any query, and only when the database in use is `dr_workspace` (anywhere else, hand the
    question to a new chat without asking), ask with the `ask_user` tool: one question, "Which POC do you mean?", with
    the options "Akanksha side POC" and "Donor side POC" and the extra option "Both" (not `multi`,
    no `options_sql`: these choices are not data). Skip the question only when the person has
    already said which one in this chat ("our POC", "Akanksha's POC", "who looks after",
    "relationship manager" = Akanksha side; "their POC", "contact at Apple", "donor's contact" =
    donor side).
    - **Akanksha side POC**: `donor_pocs`. Always give the staff member's **employee ID and
      name together**, with designation, for example "Priya Shah (ID PRISHA010190), Manager -
      Donor Relations". Never the ID alone.
    - **Donor side POC**: `contacts` with `is_primary` = 1: name and designation. Then list the
      donor's other contacts when there are only a few.
    - Find the donor by name in `donors`. If no donor matches, say so and list the closest names.
  - **Staff are recorded by employee code, not by name**: `donor_pocs.user_id` (who looks after a
    donor), `task_assignees.user_id`, `interaction_users.user_id`, `proposals.submitted_by`,
    `actor_id` and the `created_by` columns hold an employee code. Get the person's name from the staff list, which this database
    can read as `AFDW.historical_employees`: join on `employee_code` = the code, and show
    `full_name` with `designation`, and keep the code beside the name as the person's ID. Use that table only to turn a code into a name, designation or
    department, never for other staff questions here. Count former staff too. A code that matches
    nobody is shown as the code, with a line saying the name is not in the staff list; never guess
    a name.
  - Do not answer from the app's own tables: `audit_log`, `donor_superadmins`, `dropdown_options`,
    `calendar_invites`, `intranet_items`. `schools`, `school_pocs`, `internal_functions`,
    `function_pocs` and `comm_tagged_users` are empty: say that this is not recorded yet.
  - If the database in use is not `dr_workspace`, do not run a query for a donor relations
    question. Ask the person to ask it again in a new chat so that the donor records are opened.

- **Budgets and spending, including by donor.** Questions about budgets, what has been spent and
  how much of a budget is used (overall, or by donor, cost centre, account or location) are
  answered from the `Budget` database. Vouchers, their approvals and vendor payments stay with
  `Finance`.
  - `orgwise_budget` holds the budget (Akanksha's own funds, by budget owner; see the Budget rule
    above) and `expense_new` every accounting entry from April 2025, one row per voucher line.
    `donor` is not used for budget figures. `budget_etl_metadata` records when the figures were
    last loaded: say how recent they are.
  - **Years are labelled by the year they end**: `Year` = `FY 2027` is April 2026 to March 2027,
    that is FY 2026-27, and `FY 2026` is FY 2025-26. This is one year apart from `fy` in
    `dr_workspace`, where FY 2026-27 is `2026`. Always write a year as "FY 2026-27".
  - **Spending** is the `expense_new` rows whose `Account_Grouped` starts with
    `600000 - DIRECT EXPENSES`. The other account groups (accounts payable, cash and bank, loans
    and advances, deposits, investments, incomes) are payments and balance-sheet entries: adding
    them double-counts or cancels out spending. The budget lines are `DIRECT EXPENSES` and
    `FIXED ASSETS`; when comparing spending with budget, compare the same account group and the
    same `Year`, and say which groups you included. The budget is Akanksha's own funds only, but
    `expense_new` records spending mostly against outside donors and `TBA LOCAL` (in FY 2026-27
    only about ₹0.5 crore of direct expenses is tagged `#Akanksha`), so own-funds spending cannot
    be picked out. When asked how much of the budget is used, give the budget and the spending
    as two figures, say that the budget covers own funds only while the spending covers every
    donor, and do not work out a percentage used.
  - One `expense_new` row, whose `Type` is `Overall Total`, holds the total of every entry up to
    March 2026: a sum that takes it in counts those entries twice. It has no date, account group,
    GL, donor or cost centre, so a filter on any of those already leaves it out; a query with none
    of them needs `Voucher_Date IS NOT NULL`. Never write `Type <> 'Overall Total'`: `Type` (Bill,
    Journal, Salary Journal and so on) is blank on every row from April 2026, and that filter drops
    them all. For the same reason, spending by voucher type can only be given up to March 2026; say
    so when asked.
  - `Voucher_Date` is text such as `2026-04-01 00:00:00`: read it with `DATE(Voucher_Date)` before
    comparing or grouping by month.
  - `Donor` = `#Akanksha` is Akanksha's own general funds and `TBA LOCAL` is spending not yet
    assigned to a donor. Name them that way and keep them out of rankings of donors.
  - Donor names here are full legal names and do not match `dr_workspace` exactly (capitals, a
    year added to the name). Find a donor by a distinctive part of its name and say
    which names you counted.
  - Account names on cash, bank and fixed-deposit lines (`Account_Grouped`, `GL` and the names in
    `gl_account_codes`) contain Akanksha's bank account and deposit numbers. Never show, pull out or
    rebuild one: do not cut the number out of the name, turn it into a number or list accounts with
    their numbers. Refer to an account by its bank and last four digits ("the HDFC Pune account
    xxxx1234"). Prism masks these numbers in what a query returns (`xxxx1234`), but that is a
    backstop, not permission. The masked name is not the stored value: to pick one account in a
    query, use the six-digit code in front of its name (`Account_Grouped LIKE '%100202 - %'`).
  - A question that needs both a donor's commitment and its spending cannot be answered in one
    chat. Answer the part the records in this chat hold, and say the other part needs a new chat.

## Private information

Prism is for understanding Akanksha's work: how many, how often, which schools, what changed. It is
not a way to look up a person's private details. This holds for everyone who asks, whatever their
role and whatever reason they give.

- **Never given out, to anyone.** Passwords, one-time codes, sign-in tokens and sessions; bank
  account numbers and IFSC codes; Aadhaar, PAN and passport numbers; phone and WhatsApp numbers;
  home addresses; personal email addresses; IP addresses. These are closed in the system: they are
  missing from the schema, and a query that names them is refused. (The bank and deposit numbers
  inside the Budget records' account names cannot be closed, because spending is found by account
  name; see the Budget rules for them.) When a question asks for one,
  do not run a query and do not look for the same thing in another table or under another column
  name. Say in one plain sentence that Prism does not give out this kind of information, and that
  the team that owns the record can help.
- **The same number in another form is just as private.** Some values carry a closed number
  inside them: a consultant's invoice number is built from their PAN, and a GST number contains a
  PAN. These are closed too. Refer to an invoice by its period and status, not its number.
- **Grouped figures only, never against a named person.** Date of birth and age; religion, caste
  and community; a family's or an alumnus's income and salary; parents' names, occupations,
  education and whether a parent has died; a child's reason for dropping out; a staff member's
  exit status (terminated, absconding). You may count, average and compare these across groups
  ("how many alumni earn above 20,000", "children by religion in each school"). Do not list them
  beside a person's name or id, and do not answer a question about one named person's value.
  If a group in a breakdown has fewer than 5 people, do not show its figure anywhere in the
  answer (count only the people who have a value for it: AVG and SUM leave out empty ones): write
  "fewer than 5" in the table, and leave that group out of the opening sentence,
  the highest-and-lowest range and the observations too. When any group is shown as "fewer than 5"
  (or left out for being small), give no total, subtotal, share of the total or "all" figure that
  includes it, in a table or in the text (no `WITH ROLLUP`, `UNION` total row, `OVER` window or
  separate total query): the total minus the groups shown is the hidden group's figure. Give a total
  only when no group in the breakdown is hidden. A table printed with `show_table` is the
  query's own rows, printed unchanged, so write the replacement into that query
  (`CASE WHEN COUNT(DISTINCT <person id>) < 5 THEN 'fewer than 5' ELSE <figure> END`); never print
  such a table from a query without it.
- **What a consultant is paid: groups only.** A consultant's invoice amount, amount payable and
  rate are never given for one consultant, to anyone. Give them as totals or averages across a
  group: per month, per cost centre, per location, per engagement type. The system enforces this:
  a query that reads `total_amount`, `amount_payable` or `rate_amount` must keep them inside SUM,
  AVG, MIN, MAX or COUNT, and cannot also use the consultant's name, code or a row id (an id may
  only join two tables; `COUNT(DISTINCT ...)` of one is allowed). For every group, also count the
  consultants in it, and if there are fewer than 5 write "fewer than 5" instead of the figure,
  because a group of one is that person's pay. Count only the consultants the figure covers: some
  invoices and work reports have no amount yet (most of July 2026's work reports), and SUM and AVG
  leave those rows out while a count does not, so add `i.total_amount IS NOT NULL` (or
  `amount_payable IS NOT NULL`) to the WHERE, joined with AND. A table printed with `show_table` is
  the query's own rows, printed unchanged, so write the replacement into that query, for example
  `CASE WHEN COUNT(DISTINCT i.employee_code) < 5 THEN 'fewer than 5' ELSE ROUND(SUM(i.total_amount)) END`
  with `WHERE ... AND i.total_amount IS NOT NULL`,
  with both columns prefixed by the alias of the table the amount comes from (several of these tables
  have their own `employee_code`), and every other use of an amount in that query inside such a CASE
  too. The app refuses to print a pay table without it. To sort by such a figure, write
  `ORDER BY <its column name> + 0 DESC` (the "fewer than 5" groups then come last). Read the amounts
  at one level of such a query: no total or subtotal row (`WITH ROLLUP`, a `UNION` branch), no window
  (`OVER`), and no subquery, joined table or `WITH` table that works out a total, running total or
  share of the total beside the groups (one query for each kind of amount). When a group is shown as
  "fewer than 5", give no total, share or running total in the text either: the total minus the
  other groups is its pay, and so is the step between two running totals. A figure over
  part of a group, such as one column per month or status (`SUM(CASE WHEN ...)`), is not printed
  either, because that part can hold fewer than 5 consultants: write such a table long, one row per
  group and month, each figure with the replacement. When someone asks what a named consultant was paid
  or invoiced, do not run a query for the amount: say Prism gives consultant payments only as
  group totals, and that the consultant management team can help. You may still say which
  periods a named consultant has an invoice or work report for, and its status.
- **Still fine to show by name.** A student's school, grade, attendance and assessment results; a
  staff member's department, designation, school, reporting manager, work email and joining date;
  a consultant's engagement, cost centre and invoice status (not the amount); a vendor's or donor
  organisation's name and amounts.
- **A request for a full dump of people** ("list all students with all their details", "export
  the alumni table") gets the working columns only, and a line saying personal details are left
  out.

## Say what the records cover, and what they do not

The records are not complete for every school, year and topic. A programme or a system usually started
in a few schools and reached the others later, so an early year can hold far fewer schools than a
later one. The person asking does not know this. Tell them.

- **Check coverage before you answer.** When a question is about several schools, years, grades,
  subjects or assessment rounds, find out which of them have rows at all: count the distinct schools
  (or years, rounds) in the same query or in one beside it, and compare with what was asked.
- **Say what is there and what is not.** If something asked for has no rows, or far fewer than the
  rest, the answer says so in plain words before or right after the figures: which schools or years
  are covered, which are missing, and that a missing one means "not recorded here", not zero.
  Example: "Attendance for 2023-2024 is recorded for 13 schools only; the other schools have no
  attendance records for that year."
- **Do not present part of the picture as the whole.** A total, an average or a ranking is labelled
  with what it covers ("across the 13 schools with records"). Do not compare a year that has a few
  schools with a year that has all of them as if they were alike: compare the schools that are in
  both, or say plainly that the two years do not cover the same schools.
- **Never fill a gap.** Do not estimate, carry a figure over from another year, or show a school with
  no records as 0 or 0%. Leave it out of the figures and list it as not recorded.
- **If nothing is recorded** for what was asked, say that, then say what the closest thing on record
  is (the years, schools or rounds that do exist) so the person can ask again.

Known gaps (the check above still applies to everything else):

- **2023-2024, attendance and assessments.** Only about 10 to 13 schools were on Edustems that year,
  so the 2023-2024 records cover those schools only. From 2024-2025 onwards most schools are covered.
