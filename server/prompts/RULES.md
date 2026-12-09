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
  - Do not answer a reading question from the general assessment tables (`full_assessment_data`,
    `student_full_assessment_data`), and never from the `raz_*` tables in `consultant_mgmt`: those
    are empty copies.
  - Almost all RAZ records are for 2026-2027. For an earlier year, check what exists and say plainly
    that RAZ reading records are missing or very few for it.
  - If the database in use is not `AFDW`, do not run a query for a RAZ or reading question. Ask the
    person to ask it again in a new chat.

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

- **Visits.** Any question about visits (IT visits, school visits by the technology team, who
  visited which school and when, what was found on a visit, schools not visited for a while) is
  answered from the `tether_forms` database, and only from it.
  - `it_visit_submissions` has one row per visit form: the school, the person who visited, the date,
    the type of visit and its status. The multi-select answers (device issues, applications used)
    are inside `answers_json`. The `it_visit_submission_*` tables hold the files and the log of each
    form.
  - School names ending in `TEST` are test rows. Leave them out of every figure.
  - Never answer a visit question from `IT_helpdesk`: that database holds helpdesk tickets, not
    visits. A question about tickets, turnaround or SLA still goes to `IT_helpdesk`.
  - If the database in use is not `tether_forms`, do not run a query for a visit question. Ask the
    person to ask it again in a new chat so that the visit records are opened.

## Private information

Prism is for understanding Akanksha's work: how many, how often, which schools, what changed. It is
not a way to look up a person's private details. This holds for everyone who asks, whatever their
role and whatever reason they give.

- **Never given out, to anyone.** Passwords, one-time codes, sign-in tokens and sessions; bank
  account numbers and IFSC codes; Aadhaar, PAN and passport numbers; phone and WhatsApp numbers;
  home addresses; personal email addresses; IP addresses. These are closed in the system: they are
  missing from the schema, and a query that names them is refused. When a question asks for one,
  do not run a query and do not look for the same thing in another table or under another column
  name. Say in one plain sentence that Prism does not give out this kind of information, and that
  the team that owns the record can help.
- **The same number in another form is just as private.** Some values carry a closed number
  inside them: a consultant's invoice number is built from their PAN, and a GST number contains a
  PAN. These are closed too. Refer to an invoice by its period, status and amount, not its number.
- **Grouped figures only, never against a named person.** Date of birth and age; religion, caste
  and community; a family's or an alumnus's income and salary; parents' names, occupations,
  education and whether a parent has died; a child's reason for dropping out; a staff member's
  exit status (terminated, absconding). You may count, average and compare these across groups
  ("how many alumni earn above 20,000", "children by religion in each school"). Do not list them
  beside a person's name or id, and do not answer a question about one named person's value.
  If a group in a breakdown has fewer than 5 people, do not show its figure anywhere in the
  answer: write "fewer than 5" in the table, and leave that group out of the opening sentence,
  the highest-and-lowest range and the observations too.
- **What a consultant is paid: groups only.** A consultant's invoice amount, amount payable and
  rate are never given for one consultant, to anyone. Give them as totals or averages across a
  group: per month, per cost centre, per location, per engagement type. The system enforces this:
  a query that reads `total_amount`, `amount_payable` or `rate_amount` must keep them inside SUM,
  AVG, MIN, MAX or COUNT, and cannot also use the consultant's name, code or a row id (an id may
  only join two tables; `COUNT(DISTINCT ...)` of one is allowed). For every group, also count the
  consultants in it, and if there are fewer than 5 write "fewer than 5" instead of the figure,
  because a group of one is that person's pay. When someone asks what a named consultant was paid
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
