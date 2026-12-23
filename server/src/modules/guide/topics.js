// What the "What can I ask?" page says, and the tables each line depends on (user request, 15 Dec 2026: the page
// must follow the tables a person has access to, not only the databases). Written for staff who are not
// technical: the text names topics and what is recorded about them, never tables, columns or SQL. The table
// names here are read only by the server (pick.js) and never sent to the browser.
//
// `any`   on a topic: it is shown when the person can read at least one of these tables.
// `needs` on a point or example: it is shown when the person can read every entry. An entry written
//         'A.x|B.y' is satisfied by either table.
// A point or example without `needs` is shown whenever its topic is.
//
// Keep this in step with the data: when a new source is added, add a topic here and a line in the autodb
// module's DB_HINTS. `node src/modules/guide/pick.test.mjs` checks the logic; a table name that no longer exists
// is ignored and logged as a warning, so a renamed table never hides a topic by itself.
const P = (text, ...needs) => ({ text, needs });

export const TOPICS = [
  {
    id: 'students', title: 'Students and enrolment',
    about: 'Who is studying in Akanksha schools, and how that changes.',
    any: ['AFDW.active_student_data', 'AFDW.dropout_student_data', 'AFDW.potential_dropout_student_data', 'AFDW.student_data_history'],
    points: [
      P('How many students there are in a school, grade or division, and how many are girls and boys', 'AFDW.active_student_data'),
      P('Who is enrolled now and each student\'s current status', 'AFDW.active_student_data'),
      P('Students who have left, by school, grade and year', 'AFDW.dropout_student_data'),
      P('Students marked as at risk of leaving', 'AFDW.potential_dropout_student_data'),
      P('How a student\'s school, grade or status has changed from year to year', 'AFDW.student_data_history'),
    ],
    examples: [
      P('How many students are enrolled in each school this year, split by girls and boys?', 'AFDW.active_student_data'),
      P('Which schools and grades had the most students leave last academic year?', 'AFDW.dropout_student_data'),
      P('How many students are marked as at risk of leaving, school by school?', 'AFDW.potential_dropout_student_data'),
    ],
  },
  {
    id: 'attendance', title: 'Attendance',
    about: 'How regularly students come to school, month by month.',
    any: ['AFDW.student_attendance_data', 'AFDW.ptm_attendance_data', 'AFDW.swptm_attendance_data', 'Netsuite.ChildAttendanceList'],
    points: [
      P('Each student\'s attendance percentage for every month, with working days and days present', 'AFDW.student_attendance_data'),
      P('Attendance for a school, grade or division, and how it moves across the year', 'AFDW.student_attendance_data'),
      P('Students or classes below a level you choose, for example below 75%', 'AFDW.student_attendance_data'),
      P('Parents\' attendance at parent-teacher meetings', 'AFDW.ptm_attendance_data|AFDW.swptm_attendance_data'),
      P('Detailed records from 2023-24 onwards', 'AFDW.student_attendance_data'),
      P('Simpler attendance records from 2003-04 to 2023-24', 'Netsuite.ChildAttendanceList'),
    ],
    examples: [
      P('Which schools\' attendance fell the most between August and October 2026? Show the monthly attendance for each', 'AFDW.student_attendance_data'),
      P('List the grades with average attendance below 80% this year, school by school', 'AFDW.student_attendance_data'),
      P('What share of parents came to parent-teacher meetings this year, school by school?', 'AFDW.ptm_attendance_data'),
      P('How did average attendance change from 2015-16 to 2020-21, year by year?', 'Netsuite.ChildAttendanceList'),
    ],
  },
  {
    id: 'assessments', title: 'Assessments',
    about: 'How students did in term assessments and unit tests.',
    any: ['AFDW.full_assessment_data', 'AFDW.student_full_assessment_data'],
    points: [
      P('Marks and percentages in term assessments such as the MOY, and in unit tests'),
      P('Results by subject, for a student, a division, a grade, a school or all schools'),
      P('Comparisons across years, between schools, or between girls and boys'),
      P('Competency levels, and how students did on individual questions', 'AFDW.full_assessment_data'),
      P('Who was absent for an assessment', 'AFDW.full_assessment_data'),
    ],
    examples: [
      P('Compare each school\'s MOY results with the previous year\'s MOY, subject by subject, and rank schools by improvement', 'AFDW.full_assessment_data'),
      P('Where is the gap between girls and boys widest in the latest MOY assessment? Break it down by grade and subject', 'AFDW.full_assessment_data'),
    ],
  },
  {
    id: 'raz', title: 'Reading levels (RAZ)',
    about: 'Where each student is in reading, and whether that is where they should be.',
    any: ['AFDW.raz_assessment_data', 'AFDW.raz_assessment_comprehension'],
    points: [
      P('The reading level each student was assessed at', 'AFDW.raz_assessment_data'),
      P('Accuracy and comprehension scores', 'AFDW.raz_assessment_data'),
      P('The level expected for the grade, and who is below, at or above it', 'AFDW.raz_assessment_data'),
      P('Results by school, grade and division for each assessment round', 'AFDW.raz_assessment_data'),
      P('How students did on each kind of comprehension question', 'AFDW.raz_assessment_comprehension'),
    ],
    examples: [
      P('In the MOY 2026-2027 RAZ assessment, what share of students in each grade are below their expected level, by school?', 'AFDW.raz_assessment_data'),
      P('Which divisions have the lowest average comprehension score in the latest RAZ round?', 'AFDW.raz_assessment_data'),
    ],
  },
  {
    id: 'staff', title: 'Staff',
    about: 'Who works at Akanksha, who joined and who left.',
    any: ['AFDW.historical_employees'],
    points: [
      P('How many people are on staff now, by school, team or designation'),
      P('Who joined and who left in a month or a year'),
      P('Attrition, and how long people stay'),
    ],
    examples: [
      P('How many staff does each school have right now?'),
      P('How many people joined and how many left in each month of this year?'),
    ],
  },
  {
    id: 'it-visits', title: 'IT visits to schools',
    about: 'What the technology team found when they visited schools.',
    any: ['tether_forms.it_visit_submissions'],
    points: [
      P('Which schools were visited, when, and by whom'),
      P('The type of visit and whether it was completed'),
      P('How the network was working'),
      P('Device problems reported and the applications in use'),
      P('Schools that have not been visited for a while'),
    ],
    examples: [
      P('Which schools have had no IT visit in the last 30 days, and which device issues came up most in visits this year?'),
      P('How many IT visits did each team member complete each month this year?'),
    ],
  },
  {
    id: 'it-helpdesk', title: 'IT helpdesk tickets',
    about: 'IT problems raised by schools and how quickly they were solved.',
    any: ['IT_helpdesk.tickets'],
    points: [
      P('Tickets raised, by school and by kind of problem'),
      P('Which are open, in progress or closed, and who is handling them'),
      P('How long tickets took to resolve, against the agreed time', 'IT_helpdesk.ticket_tat_events|IT_helpdesk.sla_settings'),
    ],
    examples: [
      P('How many helpdesk tickets are open right now, by school, and which have been open longest?'),
      P('What share of tickets were resolved within the agreed time each month?', 'IT_helpdesk.ticket_tat_events|IT_helpdesk.sla_settings'),
    ],
  },
  {
    id: 'finance', title: 'Finance and budgets',
    about: 'What was spent, on what, and what was budgeted.',
    any: ['Finance.epv', 'Finance.payment', 'Budget.orgwise_budget', 'Budget.expense_new', 'pazy.invoices', 'pazy.expenses'],
    points: [
      P('Payment vouchers and where each one is in approval', 'Finance.epv'),
      P('Payments made, by cost centre and expense head', 'Finance.payment'),
      P('Akanksha\'s own budget, by account, cost centre and budget owner', 'Budget.orgwise_budget'),
      P('Spending by cost centre, account and donor', 'Budget.expense_new'),
      P('Vendor invoices and where they are in approval', 'pazy.invoices'),
      P('Staff expense claims', 'pazy.expenses'),
    ],
    examples: [
      P('How many payment vouchers are waiting for approval, and for how long?', 'Finance.epv', 'Finance.epv_approval'),
      P('What is Akanksha\'s budget for FY 2026-27, by budget owner?', 'Budget.orgwise_budget'),
      P('Which cost centres have spent the most so far this financial year?', 'Budget.expense_new'),
      P('How many vendor invoices are waiting for approval, by cost centre?', 'pazy.invoices'),
    ],
  },
  {
    id: 'donors', title: 'Donor relations',
    about: 'Akanksha\'s donors, what they have committed and how the relationship is going.',
    any: ['dr_workspace.donors', 'dr_workspace.commitments', 'dr_workspace.mous', 'dr_workspace.proposals', 'dr_workspace.interactions', 'dr_workspace.tasks'],
    points: [
      P('Donors by category, city and status', 'dr_workspace.donors'),
      P('Who at Akanksha looks after each donor', 'dr_workspace.donor_pocs'),
      P('Support committed for each year, and funding confirmed and received', 'dr_workspace.commitments'),
      P('MoUs, their instalments and what is due', 'dr_workspace.mous'),
      P('Proposals sent and what came of them', 'dr_workspace.proposals'),
      P('Meetings, visits and other engagements with donors', 'dr_workspace.interactions'),
      P('Tasks and next steps', 'dr_workspace.tasks'),
    ],
    examples: [
      P('How many donors do we have in each category, and how many are active?', 'dr_workspace.donors'),
      P('Which MoU instalments are overdue or due in the next 60 days?', 'dr_workspace.mous', 'dr_workspace.mou_tranches'),
      P('How many engagements did we have with donors this year, by type?', 'dr_workspace.interactions'),
    ],
  },
  {
    id: 'alumni', title: 'Alumni',
    about: 'What students went on to do after leaving school.',
    any: ['akanksha_production.student_entry', 'akanksha_production.academic_year'],
    points: [
      P('Alumni by school and by the year they finished', 'akanksha_production.student_entry'),
      P('The college and course each alumnus is in, year by year', 'akanksha_production.academic_year'),
      P('Who has graduated', 'akanksha_production.student_graduation'),
      P('Work after studies, by kind of job and sector', 'akanksha_production.employment_income_revised|akanksha_production.employment_detail_new'),
    ],
    examples: [
      P('How many alumni from each school are in college this year, and in which kinds of course?', 'akanksha_production.academic_year'),
      P('What share of each batch has graduated so far?', 'akanksha_production.student_entry', 'akanksha_production.student_graduation'),
    ],
  },
  {
    id: 'timetable', title: 'School timetables',
    about: 'Who teaches what, to which class, and when.',
    any: ['TimeTable.tt_teachers', 'TimeTable.tt_teacher_assignments', 'TimeTable.tt_timetable_cells', 'TimeTable.tt_class_subject_requirements'],
    points: [
      P('Teachers, the subjects they teach and their classes', 'TimeTable.tt_teachers|TimeTable.tt_teacher_assignments'),
      P('Periods in the week for a class or a teacher', 'TimeTable.tt_timetable_cells'),
      P('How many periods each subject gets in each grade', 'TimeTable.tt_class_subject_requirements|TimeTable.tt_timetable_cells'),
    ],
    examples: [
      P('How many periods a week does each teacher have, school by school?', 'TimeTable.tt_teacher_assignments|TimeTable.tt_timetable_cells'),
      P('Which classes have fewer Maths periods than the others in the same grade?', 'TimeTable.tt_class_subject_requirements|TimeTable.tt_timetable_cells'),
    ],
  },
  {
    id: 'consultants', title: 'Consultants',
    about: 'Consultants working with Akanksha and the paperwork around them.',
    any: ['consultant_mgmt.consultant_engagements', 'consultant_mgmt.consultant_work_reports', 'consultant_mgmt.consultant_invoices'],
    points: [
      P('Current and past engagements, and their dates', 'consultant_mgmt.consultant_engagements'),
      P('Work reports submitted and their approval', 'consultant_mgmt.consultant_work_reports'),
      P('Invoices raised and where they are in approval', 'consultant_mgmt.consultant_invoices'),
    ],
    examples: [
      P('Which consultant engagements end in the next 60 days?', 'consultant_mgmt.consultant_engagements'),
      P('How many consultant invoices are waiting for approval, and since when?', 'consultant_mgmt.consultant_invoices'),
    ],
  },
  {
    id: 'assets', title: 'Assets',
    about: 'Equipment and where it is. This register is still being set up, so it is not complete.',
    any: ['fams_mysql_dev.assets'],
    points: [
      P('Assets by type, condition and location'),
      P('IT details of devices', 'fams_mysql_dev.asset_it_details'),
      P('Results of asset verification rounds', 'fams_mysql_dev.verification_cycles|fams_mysql_dev.verification_asset_responses'),
    ],
    examples: [
      P('How many assets of each type are recorded at each location?'),
    ],
  },
];
