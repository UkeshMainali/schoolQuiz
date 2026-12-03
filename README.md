# Exam Evaluation System (EES)

A quiz website for school students, plus a teacher dashboard for quizzes and
results. Built with plain **HTML, CSS and JavaScript** and **Firebase**
(Firestore, Authentication). It runs on any static host, such as **Netlify**
from a GitHub repository. It has no server code, no Cloud Functions and no
frameworks. Firebase is loaded from Google's CDN (SDK version 12.19.0, set in
`js/firebase.js`).

- **Students** type their name, roll number, grade and section once (it is remembered on the device), see the quizzes for their grade with a status for each, and take a quiz one question at a time. They need no account and no password.
- **Students** now enter their roll number, grade and section. A registered student's name fills in by itself (and cannot be changed by the student); a new student types their name once and gets a permanent student ID.
- **The Admin** (one account) signs in to `dashboard.html` and can do everything: add teacher accounts, school settings, all quizzes and records, print, export, archive, back up, and edit students.
- **Teachers** sign in with the username and password the Admin gave them. They see only the classes (grade + section) the Admin assigned to them, manage only their own quizzes, and ask the Admin for anything else (for example correcting a student's name).

**Version 4.0** (December 2026): **Examinations** with their own access codes, eligibility checks and a separate **Exam results** page with result codes. See [section 21](#21-version-40-examinations-access-codes-and-separate-exam-results-2026-12-03).

**Version 3.3** (November 2026): shared tabs and quizzes with permissions, teacher workspaces, bulk quiz actions, the student **Check My Results** portal, and a fix for restoring backups. See [section 14](#14-version-33-sharing-student-results-portal-bulk-quiz-actions-restore-fix).

**Version 3.4** (November 2026): quizzes open per section, teachers can share in bulk, less text on screen, and resizable table columns. See [section 15](#15-version-34-opening-per-section-bulk-share-for-teachers-resizable-columns).

**Version 3.5** (November 2026): a column picker on every table (saved to each account), floating ⋯ menus, a tidier Quizzes page, short section codes, and collapsible sections. See [section 16](#16-version-35-column-picker-floating-menus-tidier-quizzes-table).
**Version 3.2** (November 2026): time limits, Live Classroom Mode, new student record. See [section 13](#13-version-32-time-limits-live-classroom-mode-new-student-record).
**Version 3.1** (November 2026): teachers grade and open answer sheets themselves, a new Overview page, help search, and live updates. See [section 12](#12-version-31-teacher-grading-new-overview-help-search-live-updates).
**Version 3.0** (November 2026) adds the Admin and teacher roles.
**If you are upgrading an existing site, follow [section 11](#11-version-30-admin-and-teacher-roles) first.**
Version 2.0 changes are in [section 10](#10-version-20-changes-and-upgrading).

---

## 1. Files

```text
classroom-quiz/
├── index.html            Student homepage: remembered details + quiz list for the student's grade
├── quiz.html             The quiz (one question at a time)
├── dashboard.html        Staff dashboard (overview, results, student record, analysis, quizzes, requests, add teacher, archive & backup, settings, help)
├── result.html           One quiz record (Admin, or the class's teachers)
├── student.html          Forwards old history links to the dashboard's Student record tab
├── my-results.html       Check My Results: a student's own performance summary (v3.3)
├── about.html            About page with the creator credit
├── assets/
│   ├── img/              EES logo (original SVG/PNG files, header logo, white sign-in logo, favicons)
│   └── site.webmanifest  App name and icons for phones
├── css/
│   ├── style.css         Shared design + the print/PDF layout
│   ├── quiz.css          Student pages
│   └── dashboard.css     Teacher pages
├── js/
│   ├── firebase.js       Firebase config + initialisation (the only place the SDK is imported)
│   ├── auth.js           Anonymous student sign-in, staff sign-in (username or email), role check, first Admin setup, activity log
│   ├── roles.js          Who is signed in (Admin or teacher) and which classes they may see
│   ├── teachersAdmin.js  Add teacher page (Admin): create, edit, username, reset password, deactivate, delete
│   ├── students.js       Student IDs: lookup, self-registration, edit/move/delete (Admin), one-time linking of old results
│   ├── studentRecord.js  Student record tab: search, filters, one student's details and quizzes, Admin actions
│   ├── requests.js       Requests tab: teachers ask the Admin; the Admin approves, declines, does it, or grants a one-time permission
│   ├── overview.js       Overview tab: needs-attention list, key figures, a card per grade with each section, recent submissions, quizzes, activity
│   ├── live.js           Live updates: small Firestore listeners that tell the open page what changed
│   ├── help.js           Help tab: guides for the Admin and for teachers, search with suggestions, keyboard shortcuts
│   ├── shortcuts.js      Keyboard shortcuts (G then a letter)
│   ├── scrollButtons.js  Left / right buttons above wide tables
│   ├── utilities.js      Shared helpers (settings, formatting, CSV, dialogs, storage)
│   ├── controls.js       Styled dropdowns, date pickers and file drop zones used on every page
│   ├── icons.js          Adds the matching Font Awesome icon to every button and menu item
│   ├── student.js        index.html: details form, quiz list and statuses
│   ├── quiz.js           quiz.html: navigation, saving, all-answers-required submit
│   ├── randomizer.js     Question and option shuffling
│   ├── antiCheat.js      Deterrents: hide on focus loss, copy/selection blocking, event log
│   ├── submission.js     Student Firestore reads/writes
│   ├── questionBank.js   Question-bank parser, quiz builder and merger (teacher only)
│   ├── grading.js        Marking logic (teacher only)
│   ├── dashboard.js      Dashboard sign-in and tabs
│   ├── teacherState.js   Quiz list + settings shared by the dashboard parts
│   ├── records.js        Teacher data access: queries, review, archive, restore, delete, import
│   ├── recordsView.js    Results and Archive tables (browse, filter, select, bulk actions)
│   ├── print.js          Print / PDF reports, grouped by student
│   ├── backup.js         Backup file (JSON), summary CSV and detailed CSV
│   ├── backupImport.js   Import a backup file with preview and duplicate check
│   ├── analytics.js      Calculations (Analysis tab, overall and average per student)
│   ├── analyticsView.js  Analysis tab
│   ├── quizAdmin.js      Quizzes tab: quiz tabs, sortable quiz table, add (separate or merged), edit, move, archive, delete
│   ├── quizCategories.js Quiz tabs: load, create, rename, delete (moving quizzes first), move quizzes
│   ├── tableSort.js      Column sorting shared by every dashboard table
│   ├── pager.js          Page navigation (50 per page) shared by the dashboard tables
│   ├── settingsAdmin.js  School settings tab: grades, sections per grade, students per section (highest roll number)
│   └── result.js         result.html logic
├── data/
│   └── sample-questions.json   Example of the older single-lesson format (blocked on Netlify)
├── firestore.rules       Security rules (the real protection)
├── firestore.indexes.json  1 optional index (teacher Overview reads fewer documents; see section 12)
├── 404.html              "Page not found" page
├── netlify.toml          Netlify settings: no build, blocked files, headers
├── .gitignore            Keeps real question banks and logs out of GitHub
├── firebase.json         Used only by the Firebase CLI to deploy rules (not for hosting)
├── .firebaserc           Points the Firebase CLI at project quiz-f4828
└── README.md
```

---

## 2. How it works

### Firestore collections

| Collection | Contents | Who can read | Who can write |
|---|---|---|---|
| `teachers/{uid}` | One per staff account: `role` (`admin` or `teacher`), `teacherId` (stable), name, username, `classes` `{ "6": ["A","B"] }`, `status` (`active`/`disabled`). **No passwords.** | That person and the Admin | Admin only (a teacher cannot change their own role or classes) |
| `system/admin` | Which account is the Admin (written once, at first setup) | Staff | Nobody after the first setup |
| `usernames/{username}` | Username → the sign-in email of that teacher account | Anyone (one name at a time, no listing) | Admin |
| `teacherSettings/{teacherId}` | A teacher's own quiz tabs | That teacher | That teacher |
| `students/{id}` | Permanent student record: name, grade, section, roll number, earlier names | Admin; teachers for their classes | Admin (and a student registering themselves once) |
| `studentIndex/{grade_section_roll}` | Finds a student from roll number + grade + section; can be created only once, so no duplicates | Anyone signed in (one at a time) | Admin (and self-registration) |
| `requests/{id}` | Teacher requests to the Admin | The Admin; a teacher their own | Teachers create; the Admin decides |
| `activity/{id}` | Log of staff actions (teachers created, quizzes added, records archived, requests decided…) | Admin | Staff add lines; nobody edits or deletes |
| `settings/school` | Grades, sections of each grade, pass mark, students per section (`classSizes`, also the highest roll number) | Any signed-in user | Admin |
| `settings/quizCategories` | The Admin's quiz tabs: `{ categories: [{ id, name }] }`, in display order | Any signed-in user (names only) | Admin |
| `quizzes/{quizId}` | Quiz list entry: title, grade, question count, marks, lessons, open/closed, archived, `categoryId` (its tab). **No questions, no answers.** | Students: open quizzes only. Teacher: all | Teacher |
| `quizContent/{quizId}` | The questions and options. **No correct answers.** | Students: only while the quiz is open. Teacher: all | Teacher |
| `answerKeys/{quizId}` | Correct answers, accepted short answers, explanations, pass mark | **Teacher only** | Teacher |
| `attempts/{attemptId}` | Student details, question order, answers, warnings, timestamps, review status | The student who created it, and the teacher | The student (until submitted). The teacher can only set the review status, copy and delete. |
| `results/{attemptId}` | Calculated marks, per-question correctness, teacher overrides | **Teacher only** | Teacher |
| `archivedAttempts/{id}`, `archivedResults/{id}` | Archived records (moved here, not deleted) | **Teacher only** | Teacher |

Quizzes made with version 1 keep their questions inside `quizzes/{quizId}`.
They keep working; see section 10.

`attemptId` is `quizId_grade_section_roll`, for example
`g6-lesson-1_6_A_12`. Because the id is fixed, a student has **one current
attempt per quiz**, and the rules reject a second one. When the teacher allows
a retake, the old attempt is kept under a new id (`…~<time>`) and marked as a
**previous attempt**, so history is never lost. Results use the same id as
their attempt, so grading again overwrites the result instead of duplicating it.

### Student workflow

1. The student opens the site. Firebase signs them in **anonymously** in the background.
2. The first time, they enter name, roll number, grade and section. The section list shows only the sections of the chosen grade. The details are saved on the device (`localStorage`) and filled in next time. **Change details** edits them, and **Not you? Switch student** clears them on a shared computer.
3. The homepage lists the open quizzes **for the student's grade** (plus version 1 quizzes without a grade), each with its title, grade, number of questions and marks, lesson information for merged quizzes, and a status: *Not started*, *In progress (5/9)*, *Completed* or *Started on another device*. Quizzes are never combined unless the teacher merged them.
4. On **Start**, the quiz shuffles the question order and the option order of every question, and saves that order. Previous and Next never reshuffle, and neither does a refresh.
5. Every answer is saved on the device immediately, and to Firestore at most once a minute, on the review screen and when leaving the page.
6. **Every question must be answered before submitting.** The review screen shows which questions are missing (in orange) and the message *"Please answer all 2 remaining questions before submitting."*, the Submit button stays disabled, and **Go to first unanswered** jumps back. The check is done again in JavaScript just before submitting, and the security rules refuse a submission that does not answer every question.
7. Submitting is **one write** that sets `status: "submitted"`. After that the rules lock the attempt. If the internet is down, the student sees a clear "NOT submitted yet" message, and the submit is retried automatically when the connection returns.

### Teacher workflow

1. Sign in. **Results** shows records by **Grade → Section → Quiz**, with counts on each grade and section.
2. **Grade all eligible** marks every submission that has no current result. Grading runs in the teacher's browser, because it needs the answer key.
3. Review each submission: **Accept**, **Decline** (kept, but left out of averages) or **Mark pending review**. The time and the teacher's email are recorded.
4. Print or save as PDF: one quiz report, results grouped by student, answer sheets, or student histories, each as one combined document.
5. Export a **summary CSV** (one row per attempt) or a **detailed CSV** (one row per question).
6. When an answer key or pass mark changes, results show **Needs regrading** until they are graded again. Overrides made by hand are kept.

Correct answers are **never sent to student browsers**. Students load only
`quizzes` and `quizContent`, which have no answers. This was checked in the
tests by capturing the student's network traffic (version 1 test) and by
reading every stored student-visible document (version 2 test).

### Screenshots and copying: what is and is not possible

A website **cannot reliably prevent screenshots** or photos of the screen. The
quiz page uses deterrents only:

| Protection | What it really does |
|---|---|
| Correct answers kept on the server, teacher only | **Real protection**, enforced by the security rules. |
| One attempt per student, all answers required, attempt locked after submit, grade check | **Real protection**, enforced by the security rules. |
| Question hidden ("Quiz paused") when the window loses focus, the tab is hidden, or a screenshot shortcut (Print Screen, Win+Shift+S, Cmd+Shift+3/4/5) is pressed | Deterrent. Shortcut detection happens *after* the key press on most systems, so some screenshots still succeed. It does not stop phone cameras or a second device. |
| Name and roll number watermark on the question | Deterrent: a leaked picture shows whose screen it was. |
| Text selection, copy, paste, right-click and printing blocked on the quiz | Deterrent. Easily bypassed by anyone who knows browser developer tools. |
| Keys locked from the moment the quiz starts until it is submitted: F1 to F12, Esc, Tab, Alt, Home/End, Ctrl/Cmd shortcuts (copy, paste, print, find, new tab, save, developer tools), and Backspace/Delete outside the answer box | Deterrent. Typing in a short-answer box still works (Backspace, Delete, Home/End, Ctrl+A/Z/Y). Before the quiz starts and after it is submitted, every key works normally. |
| Windows key and Alt+Tab blocked in fullscreen (Keyboard Lock API) | Works only in **Chrome and Edge on a computer**, only in fullscreen and only on HTTPS (Netlify is HTTPS). Esc must then be held down to leave fullscreen. Other browsers ignore it. |
| Keys a website can never block | Ctrl+Alt+Delete, Fn, and outside fullscreen the Windows key, Win+Shift+S and Alt+Tab go straight to the operating system. The question is hidden as soon as the window loses focus and the switch is recorded. |
| Tab switches, fullscreen exits, screenshot-key presses and blocked keys are counted and shown to the teacher | Information, not proof. Each kind of blocked key is logged at most once every 5 seconds. |

## 3. Setup (one time)

You need the Firebase project **quiz-f4828** (already configured in
`js/firebase.js`) and a Google account that owns it.

### 3.1 Turn on sign-in methods

Firebase console → **Build → Authentication → Sign-in method**:

1. Enable **Anonymous** (for students).
2. Enable **Email/Password** (for the teacher).

### 3.2 Create the Firestore database

Firebase console → **Build → Firestore Database**. If no database exists yet,
choose **Create database**, then **Production mode**, then a location near
your school.

### 3.3 Create the Admin account (new sites only)

Upgrading a site that already has a teacher account? Skip this: see section 11.

1. **Authentication → Users → Add user.** Enter the Admin's real email and a strong password. Passwords are never stored in the website code.
2. Copy the new user's **User UID**.
3. **Firestore Database → Data → Start collection.** Collection ID: `teachers`. Document ID: *paste the UID*. Add a field `email` (string) with the email, then **Save**.
4. Sign in to `/dashboard.html` with that email. The page asks for your name and offers **Make this account the Admin**. Press it. This works **only once**: after it, no other account can become Admin.

All other staff are added from the dashboard's **Add teacher** page. Never add
more `teachers` documents by hand.

Tip: if you sign in to the dashboard before creating the document, the
**Access denied** screen shows the UID you need to copy.

### 3.4 Publish the security rules

**Option A: Firebase CLI (recommended).** The CLI is a tool on your own
computer for deploying. It is not server code. You need Node.js installed.

```bash
npm install -g firebase-tools
firebase login
cd classroom-quiz
firebase deploy --only firestore:rules
```

**Option B: Firebase console.**

**Firestore Database → Rules**: replace everything with the contents of `firestore.rules`, then **Publish**.

No composite index is needed. (Version 1 used one on `attempts`; you can leave it or delete it.)

### 3.5 Put the website online (GitHub + Netlify)

The site is plain static files: there is no build step, and nothing needs
Firebase Hosting. All links between pages are relative, and file names are
written exactly as they are referenced (Netlify's servers are case-sensitive,
so do not rename `antiCheat.js` to `anticheat.js`, for example).

**1. Put the code on GitHub**

1. On GitHub, create a new repository (for example `classroom-quiz`). It can be private.
2. Upload the contents of the `classroom-quiz` folder so that `index.html` is at the **top level** of the repository, not inside a sub-folder. You can use **Add file → Upload files** on GitHub, or `git push`.
3. **Do not commit your real question-bank JSON files.** They contain the correct answers, and anyone can read a public repository. Keep them on your computer and import them in the dashboard. `.gitignore` already ignores a `question-banks/` folder if you want to keep them next to the project.

**2. Connect Netlify**

1. On Netlify: **Add new site → Import an existing project → GitHub**, then pick the repository.
2. Leave **Build command** empty, and set **Publish directory** to `.`. `netlify.toml` already sets both, so the defaults it shows are fine.
3. Press **Deploy**. Your site appears at `https://<your-site-name>.netlify.app`. You can rename it under **Site configuration → Change site name**, or add your own domain under **Domain management**.
4. Each time you push to GitHub, Netlify publishes the new version automatically.

`netlify.toml` also:
- returns *404 Not found* for `/data/…`, `/question-banks/…`, `README.md` and `firestore.rules`, even if they are in the repository
- tells browsers to check for updates on every visit, so students never run an old copy after you change something
- adds basic security headers, and keeps the teacher pages out of search engines

`404.html` is the "Page not found" page Netlify shows for unknown addresses.

**3. Allow the Netlify address in Firebase (important)**

Firebase console → **Authentication → Settings → Authorized domains → Add domain**:
- add `<your-site-name>.netlify.app`
- add your own domain too, if you use one (for example `quiz.myschool.edu.np`)

If you restricted the API key in **Google Cloud console → APIs & Services →
Credentials** (by "HTTP referrers"), add the same addresses there as
`https://<your-site-name>.netlify.app/*`. An unrestricted key, which is the
default, needs nothing.

**Checking it works:** open the Netlify address, start a quiz as a test
student, then sign in at `/dashboard.html` and look for the attempt. Use
**Delete** on that record to remove the test attempt afterwards.

**Trying it on your own computer:** run a local web server in the folder,
for example `python3 -m http.server 5000`, and open `http://localhost:5000`.
Opening the HTML files by double-clicking does not work, because browsers block
JavaScript modules on `file://` pages.

### 3.6 First use

1. Open `/dashboard.html` and sign in as the Admin.
2. **School settings**: add your grades, and the sections of each grade (sections can have names like *Mount Everest*). Set the default pass mark, and optionally the number of students in each section. That number is the highest roll number students of the section can enter (40 allows 1 to 40), and it also shows how many students have not submitted. Leave it empty for no limit.
3. **Quizzes**: choose your question-bank files, pick the grade for each lesson, choose separate quizzes or a merged quiz, tick **Open the new quizzes for students now**, and press **Add**.
4. **Add teacher**: create an account for each teacher and tick their grades and sections.
5. Give students the site address, and each teacher their username and password (privately).

---

## 4. Question banks (JSON format 2.0)

One file can hold several lessons. When you add a file you choose, per
lesson, whether it becomes **its own quiz** or part of **one merged quiz**.

```json
{
  "schemaVersion": "2.0",
  "title": "Grade 6 Computer Science, lessons 1 to 3",
  "grade": "6",
  "lessons": [
    {
      "lessonId": "lesson-1",
      "title": "Handling and Modeling Data",
      "questions": [
        {
          "id": "q01",
          "question": "Organizing, sorting, and representing data in a meaningful way together make up which process?",
          "type": "multiple_choice",
          "marks": 1,
          "options": [
            { "id": "a", "text": "Handling data" },
            { "id": "b", "text": "Writing computer programs" }
          ],
          "correctAnswer": "a"
        }
      ]
    }
  ]
}
```

| Field | Notes |
|---|---|
| `schemaVersion` | `"2.0"`. Files with `"1.0"` (your current files) still import. |
| `grade` | **New in 2.0.** On the file, or on a lesson (a lesson's grade wins). It must be one of the grades in School settings. If it is missing or unknown, the dashboard asks you to choose the grade before anything is saved. Students only see quizzes of their own grade. |
| `lessonId` | Identifies the lesson. The quiz id is made from the grade and the lesson id (for example `g6-lesson-1`). |
| `title` | The quiz name students see. |
| `questions[].id` | Unique **within its lesson**. The same id (such as `q01`) can appear in other lessons. |
| `type` | `multiple_choice` (or `mcq`), `true_false`, or `short_answer`. |
| `marks` | A positive number. Defaults to 1. |
| `correctAnswer` | The `id` of the correct option (`"a"`). The option's exact text also works. |
| `version`, `passPercent`, `subject`, `description` | Optional, on the file or a lesson. `passPercent` overrides the default pass mark for that quiz. `description` is shown to students. |
| `explanation` | Optional. Teacher only. Never sent to students. |
| `image` | Optional image URL shown with the question. |

For `short_answer` questions use `"acceptedAnswers": ["Central Processing Unit"]`
instead of options. `trimWhitespace` (default true) ignores extra spaces, and
`caseSensitive` (default false) controls upper and lower case.

A lesson with no questions (like Lesson 9 at the moment) is **skipped with a
note**. The older single-lesson format (`{ "metadata": {...}, "questions": [...] }`
with `correctOptionId`) still works; `data/sample-questions.json` is an example.

### Adding quizzes

1. Dashboard → **Quizzes → Add quizzes from question bank files** → choose one or more files.
2. Tick the lessons to use and check the **grade** of each.
3. Choose **Separate quizzes** (each lesson is its own quiz) or **Merge into one quiz** (all ticked lessons, which must have the same grade). A merged quiz keeps the lesson of every question (shown to students and in the analysis), and identical questions are only included once.
4. **If a quiz with the same ID already exists:** *Keep both* (the default) saves the new quiz under a new ID such as `g6-lesson-1-2`. *Replace* updates the existing quiz (its submissions then show **Needs regrading**). Nothing is ever replaced without you choosing it.
5. Check the list of what will be created, and press **Add**.

There is no limit on the number of quizzes. Any problem in a lesson (missing
answer, an answer that matches no option, duplicate ids, invalid JSON) is
listed, and that lesson is not added, so a quiz is never published with
questions silently missing.

The site never reads question files from the server. It only reads the file
you choose, so the answers stay on your computer and in the teacher-only
`answerKeys` collection. **Do not put your question banks in a public GitHub repository.**

### Managing quizzes

**Tabs.** The row at the top of the quiz list holds your own tabs (for
example *Examinations*, *Practice tests*), after *All quizzes*. **New tab**
creates one; **Rename tab** and **Delete tab** appear next to the open tab's
name. With many tabs the row scrolls sideways (drag, swipe or mouse wheel); it
never scrolls up and down. Tab names are saved in Firestore, so they are the
same after a refresh, after signing in again and on another computer.

- Quizzes from before tabs existed, and quizzes whose tab was deleted, have
  no tab: they show under *All quizzes* with "—" in the Tab column. Nothing
  needs migrating.
- **Upload into a tab:** open the tab, then choose the files. Step 3 of the
  preview shows the tab the new quizzes go to, and you can pick another one.
  A quiz that *replaces* an existing one stays in its current tab.
- **Move quizzes:** **⋯ → Move to tab** on a row, or tick several quizzes and
  press **Move to tab** in the bar above the table. Only the quiz's tab
  changes; its ID, grade, lessons, questions, answer key and student records
  stay as they are.
- **Deleting a tab** never deletes quizzes. An empty tab asks for a simple
  confirmation. A tab with quizzes asks where they should go (another tab or
  no tab) and needs a tick before it is deleted.

**The table** can be searched by title or ID and filtered by grade and status
(open, closed, archived), inside the chosen tab. Click a column heading to
sort by it and again to reverse; the arrow shows the sorted column. Sorting
applies to the whole filtered list, not just the rows on screen (the table
shows 200 rows at a time with *Show more*). For each quiz: **Open / Close**,
**Edit** (title, grade, description for students, pass mark), and in the
**⋯** menu **Move to tab**, **View answer key**, **Archive / Unarchive** (an
archived quiz is closed and hidden, nothing is deleted) and **Delete**. To
change the questions of a quiz, add the file again and choose *Replace*.

---

## 5. Using the dashboard

**Results**
- **Browse** by Grade → Section → Quiz. Each choice narrows what is read from Firestore. The choice is remembered.
- **Filter** what is loaded: search by name or roll number, status (in progress, needs grading, graded, pending review, accepted, declined, passed, failed, left the quiz 3+ times, previous attempts), and submission dates. **Clear filters** resets them.
- **Sort** by clicking a column heading.
- **Select** records with the checkboxes (or the header box for all shown). The selection bar offers Grade, Accept, Decline, Print, Export and Archive for the selected records.
- **Print**, **Export** and **More** (Regrade, Archive or Delete all shown) above the table work on every record that matches the current filters. Print offers *Results by student* and *Answer sheets by student*; Export offers *Summary CSV*, *Detailed CSV with answers* and *Backup file*.
- The **⋯** menu on a row: view details, student history, grade or recalculate, accept, decline, mark pending review, print, archive, delete.
- Records load 300 at a time; **Load more** reads the next 300. The dashboard does not update live: press **Refresh** for new submissions.

**Submission states.** A record is *In progress* until the student submits.
After that it has a grading state (*Needs grading*, *Needs regrading* or
*Graded*, with Pass/Fail) and a review state (*Pending review*, *Accepted* or
*Declined*). Declined submissions are kept but are not graded and are left
out of all averages and analysis. Review changes record who made them and when.

**Printing and PDF.** Every print builds **one document**, so the browser's
print dialog (**Save as PDF**) gives a single combined PDF. All reports are
grouped by student. A student is identified by **grade + section + roll
number**, never by name, so two students with the same name stay separate
and different spellings of one student's name are shown together.

| Report | Where | Layout |
|---|---|---|
| **Quiz report** (one attempt) | Result page → Print, or the row menu | Student (name, roll, grade, section), then the quiz summary (marks obtained, total, percentage, status, submitted), then each question: question, student's answer and correct answer side by side, marks awarded / maximum with ✓ or ✗. |
| **Results by student** | Results → Print | Per student: overall performance, then a table of their quizzes (submitted, marks, %, status). No answers. A student with one attempt gets the quiz summary instead. |
| **Answer sheets by student** | Results → Print | As above, followed by every quiz's questions and answers. Each student starts on a new page. |
| **Student record** | Student record → Print (one student or all students shown), with or without answers | The same layout for the student's whole history. |

Pages are A4 with page numbers. Headings stay with the content under them,
a question is never split across pages, and the answer heading repeats when
a quiz's answers continue on the next page. In Chrome or Edge choose *Save as
PDF*, paper A4, and keep *Headers and footers* off.

**How overall performance is calculated.** Only *counted* attempts are used:
graded with the current answer key and **not declined**. Attempts pending
review are counted but labelled as pending (the report shows how many are
accepted and how many pending). In-progress, not graded, needs-regrading and
declined attempts are listed with a "Not counted" note. If a student took
the same quiz more than once, only the latest counted attempt counts.

- **Overall percentage** = total marks obtained ÷ total marks possible × 100 (quizzes with more marks weigh more).
- **Average quiz percentage** = the mean of the counted quizzes' percentages (every quiz weighs the same).
- **Quizzes attempted** counts different quizzes, not attempts.

Example: 1/4 (25%) and 9/10 (90%) give an overall percentage of 10/14 = 71.4%
and an average quiz percentage of (25 + 90) / 2 = 57.5%.

**CSV exports.** Both respect the current filters, or the selection when
exported from the selection bar. Values containing commas, quotes or line
breaks are quoted correctly, and the file opens in Excel with the right
characters. Text that starts with `=`, `+`, `-` or `@` gets a leading `'` so
spreadsheets do not run it as a formula.

- **Summary CSV**, one row per attempt: Student ID, Student name, Roll no., Grade, Section, Quiz ID, Quiz, Attempt ID, Submitted at, Marks obtained, Total marks, Percentage, Result, Grading status, Review status.
- **Detailed CSV**, one row per question: the summary columns plus Question no., Question ID, Lesson, Question, Student's answer, Correct answer, Question result, Marks awarded, Maximum marks. Student ID (grade-section-roll), Quiz ID and Attempt ID stay the same between exports, so rows can be matched in a spreadsheet.

**Result page** (click a student's name): marks, all answers next to the
correct answers, activity log, short-answer overrides, and the per-record
actions (grade/recalculate, accept/decline/pending, print, student history,
allow retake, archive/restore, delete).

**Student record** (its own tab, formerly Student history): choose a grade and optionally a section,
then search by name or roll number. The list shows each student's quizzes,
counted quizzes, overall and average percentage. Open a student to see every
attempt across all quizzes (previous attempts and, if ticked, archived
records included), with status badges and "Not counted" notes. Print one
student's history or the histories of all students shown, with or without
answers. The "Student record" links on the Results tab, the result page and
the Analysis tab open this tab directly. Old `student.html?grade=…` links
forward to it.

**Delete.** Deleting needs a confirmation that shows how many records will be
deleted, and deleting more than one record also needs a tick box. The dialog
offers to **download a backup file first** (on by default). Deleted records can
be brought back only from such a backup.

**Archive & backup**
- Archiving moves records out of Results into the archive. They are not deleted, can be viewed, filtered, printed and exported, and can be restored at any time. A student whose record is archived can take that quiz again while it is open; if they did, the restored record gets a new ID instead of overwriting the newer attempt.
- **Export → Backup file** downloads a JSON file with everything needed to restore the records (attempt, answers, result, original timestamps).
- **Import a backup file** checks the file (format and version, required fields, duplicate IDs), shows a preview with counts and a list of skipped records, and asks for confirmation. Records that already exist in Results or the archive are **never overwritten**: they are skipped, or added as separate copies if you choose that. You choose whether the records go into Results or the archive. Original timestamps are kept.

**Analysis**: filters for grade, section, quiz and submission dates. Shows
an overview, grade comparison, sections (highest and lowest, not submitted
when class sizes are set), quizzes, score distribution, students, the hardest
and easiest questions, lesson averages and the weakest lessons. Only graded,
not declined submissions count. Marks are averaged only within one quiz;
across quizzes percentages are used, because quizzes have different totals.

**School settings**: grades, the sections of each grade (add, rename,
remove), class sizes and the default pass mark. Renaming or removing a section
never changes existing records; they keep the name they were submitted with.

---

## 6. Security and limitations (please read)

Firebase **API keys are not secrets.** Anyone can see the key in the page
source. Your data is protected by **Authentication + Security Rules**, which
Firebase enforces on its servers. All of the following are enforced by
`firestore.rules`, not by hiding buttons:

- Students cannot read `answerKeys`, `results`, the archive, `teachers`, closed quizzes or their questions, or anyone else's attempt. They cannot list attempts.
- A student can create only one attempt per quiz and roll number, only for an open, non-archived quiz, **only for a quiz of the grade they entered** (or a version 1 quiz without a grade), with an empty answer sheet, and only for their own anonymous account.
- While the quiz is in progress, a student can change only answers and progress fields. They cannot change their name, roll number, grade, section or question order, answer questions that are not in their quiz, lower their warning counters, or set a review status.
- **A submission must answer every question.**
- After submitting, the student cannot change the attempt. The teacher can only set the review status (accept/decline/pending), copy the record (archive, restore, retake, backup import) and delete it; answers can never be edited.
- Only accounts with an active `teachers/{uid}` document that has a role can use the dashboard data. Only the Admin can create or change these documents, and a teacher cannot change their own role or classes. See section 11 for the full list of what teachers can and cannot do.

What a frontend-only app **cannot** do:

- **Automatic grading on submit.** Grading needs the answer key, so it happens in the teacher's signed-in dashboard. With Cloud Functions (excluded here) it could run on the server.
- **Verify who a student really is or what grade they are in.** Students do not log in, so they declare their own grade, and someone could type another student's roll number. The grade rule stops a student from starting a quiz of a different grade than the one they entered, but a student could enter a wrong grade. For real identity you would need student accounts.
- **Prevent screenshots or determined cheating.** See the table in section 2.
- **Hide the quiz questions.** Students must receive the questions to answer them. Only the answers are kept secret.
- Someone who knows Firebase could sign in anonymously and create junk attempts for an open quiz. Close quizzes when you are not using them. **Firebase App Check** (with reCAPTCHA) is an optional, frontend-only way to reduce this.

---

## 7. Performance and Firestore usage

- **Students:** the homepage reads the settings, the open-quiz list (small documents without questions) and one status check per quiz. Starting reads one quiz's questions. About 3 writes per student per quiz plus one per minute of activity.
- **Teacher, Results and Archive:** **50 records per page**. Opening the tab reads one count and the first 50 records of the chosen grade/section/quiz (plus their results, up to 6 small queries at a time). **Next** and **Previous** read the next or previous 50. Grade, section and quiz are Firestore filters, so they always cover every record.
- **Sorting, searching and the status/date filters** must look at every record of the scope, not just one page. The first time you use one of them (or press **Show summary**, or run an action on *all shown*), the whole scope is read once in blocks of 500 and kept in memory; after that sorting, searching and paging are instant until you press Refresh or change grade, section or quiz. Choosing a grade, section or quiz first keeps this read small. Up to 5,000 records are read this way; above that the count says so.
- **Why not sort in Firestore?** Sorting a filtered query by name, marks or date in Firestore needs a composite index for every combination of filter and column (dozens), and marks live in a separate collection that cannot be sorted together with the attempts. Reading pages in document order needs **no index at all**, so nothing has to be deployed and nothing can break on the live project. The cost is one larger read the first time you sort or search a big scope.
- **Student history and Analysis** need every record of the chosen grade/section to calculate per-student and per-question figures, so they read it all (active and archived at the same time, up to 3,000 records) and then show **50 students per page**. Choosing a section makes this much faster.
- **Quizzes:** the quiz list is small (no questions inside) and is read once; the table shows 50 quizzes per page, and search, filters and sorting cover all of them.
- **Live updates (v3.6)** use small listeners, so an open dashboard costs very little: the 10 newest **submitted** attempts (a document is read once, when a student submits; progress saves of students still answering are not read), for the Admin the single newest result and review, for teachers one small signal document per class (`live/{grade_section}`), the quiz list, settings, students and requests. A new submission makes the visible page re-read only what it shows: Results re-reads the changed rows (anything else at most once a minute), the Overview its counts at most once a minute, the student list at most once a minute, Analysis at most every 5 minutes. "Taking a quiz now" on the Overview is one count query per class, checked every 90 seconds while the Overview is on screen.
- **Local copy on staff computers (v3.6).** The dashboard and result pages keep what the listeners have read (quizzes, students, tabs, settings) in the browser (IndexedDB). Opening the dashboard again within 30 minutes reads only what changed, instead of every student and quiz again. Signing out deletes the copy. Student pages keep nothing.
- **Bulk actions** (grade, review, archive, restore, delete, import) are written in batches of at most 400 writes, with each record's documents in the same batch, so a record is never half moved. If something fails part way, the message says how many records were completed and the rest are untouched.
- **No composite index is required.** `firestore.indexes.json` lists 3 *recommended* indexes for teacher accounts (section 17); without them a teacher's dashboard checks for new submissions every 90 seconds and reads its student list in full when it opens. Otherwise: every query uses equality filters plus document-id order, which Firestore serves from its automatic indexes. (This was checked on the emulator, which does not enforce indexes; if the live project ever reports a missing index, the error message contains a link that creates it.)
- The free Spark plan allows 50,000 reads, 20,000 writes and 20,000 deletes per day; the count starts again at midnight Pacific time (1:45 PM in Nepal). When it runs out, nothing can be read or written until then, and the security rules cannot check anything either, so submits and retakes are refused. Version 3.6 cut the reads a test costs (see section 17).

Measured on the emulator: **40 students taking a 20-question quiz at the
same time** all submitted, with all 20 answers stored, at about 3 writes per
student. An emulator test is not a guarantee for your school network; try a
short quiz with a few students first.

---

## 8. Testing that was done

All tests ran against the Firebase Emulator Suite (Auth + Firestore) with the
real `firestore.rules`, using headless Chromium, on 23 November 2026:

- **Security rules (64 checks):** everything from version 1, plus: quiz content readable only while open; students cannot list or write it; grade 6 student cannot start a grade 7 quiz; quiz without a grade open to all grades; section names with spaces accepted, other characters refused; archived quizzes cannot be started; submission with an unanswered question refused; students cannot set review fields; teacher can set only the review fields, only to valid values; teacher can create record copies; archive teacher-only.
- **End to end, version 2 (68 checks):** settings per grade (rename, class size, new grade with spaced section names); your three real question-bank files: grade required before adding, 8 separate quizzes with grade-prefixed IDs, Lesson 9 skipped; no answers in any list or content document; adding Lesson 1 again keeps both (9 quizzes, nothing replaced); merging lessons 1 to 3 into one 27-question quiz with lesson info on each question; a schema 2.0 file with grade 7; quiz search, grade filter, merged badge, edit (title, pass mark, new key stamp), archive; student: sections follow grade, details remembered after reload, only own-grade open quizzes listed, grade check from the browser console refused, all-answers-required (button disabled, message, rules refusal of a forced incomplete submit, jump to first unanswered), submit, *Completed* status on the homepage, quiz hidden on focus loss, text not selectable, switch student; 340 extra records: paging (300 + load more), section chips with counts, grade all eligible (341 graded), grade → section → quiz scope, accept and decline with timestamp and teacher, declined left out of averages; **combined print** of the accepted students and of all 114 students of one section (one A4 PDF with page numbers); backup export (114 records, timestamps kept); archive 10; bulk delete of 104 with count and tick confirmation; archive tab and restore; backup import with duplicate detection (104 added, 10 skipped) and original timestamps kept; re-import finds only duplicates; analysis with sections and lessons; retake keeps the previous attempt; student history.
- **Version 1 data:** a version 1 quiz (questions inside the quiz document, no grade) and version 1 settings (one shared sections list) were loaded: the student saw the old sections and the old quiz, and took and submitted it.
- **Load:** 40 simultaneous students, 20 questions each: 40/40 submitted, all answers stored, about 3 writes per student.
- **Phase 2: reports and history (49 checks):** three quizzes with different totals; one student with a low quiz, a high quiz, an earlier attempt and a declined attempt, a second student with two name spellings and an in-progress attempt, and a student with the same name in another section. Checked: 3 groups for 7 attempts; same name in another section kept separate; name spellings merged; overall 71.4% (weighted) and average 57.5% (mean); declined, earlier and in-progress attempts listed but not counted; results print without answers; answer sheets with all 46 questions; long question and multi-line answer printed; individual quiz report with the summary first; summary CSV columns, one row per attempt, quiz title with comma and quotes; detailed CSV, one row per question, multi-line answer with quotes and comma read back exactly, stable IDs; export of a selection; Student history tab: list, search by name and roll, section filter, detail with overall and average, print of one student with answers and of all students; history links, old `student.html` links and the Results row link; no horizontal page scroll at phone and tablet width. The PDFs were checked by eye.
- **Design overhaul (18 checks), plus every suite above re-run after it:** no browser dropdown or date field is visible; the styled dropdown opens, filters the table, keeps the real field's value and closes with Escape; Clear resets the dropdown and date labels; picking a day in the date picker filters by date; menus close on an outside click; dropping a file on the picker opens the import preview; Analysis switches views; the student's section dropdown works; Show password works. No sideways page scroll on any dashboard tab at phone and tablet width.
- **Header, icons and key locking (5 checks), plus every suite above re-run after it:** keys work normally before the quiz starts; once it starts F1/F5/F11/F12, Esc, Tab, Alt+Tab, Alt, the Windows key, Home/End, Backspace/Delete and Ctrl+C/F/T/P are blocked; Backspace, Delete, Home/End and Ctrl+Z/A/arrows still work in a text box, and Backspace really deletes typed text; copy/paste, F-keys and Tab stay blocked inside the box. These use simulated key presses in Chromium; the Keyboard Lock behaviour for the real Windows key needs a Windows PC to confirm. No sideways scroll on the homepage or About page at 390px and 360px.
- **Phase 3 (83 checks in the browser, 19 more security-rule checks), plus every suite above re-run after it:** create three tabs (saved in Firestore, shown in order), duplicate and reserved names refused, rename, move one quiz (only `categoryId` changes, no duplicate records), move two at once, tab shows only its quizzes, empty-tab message, upload into the selected tab and into a tab picked in the preview, delete an empty tab, delete a tab with quizzes (confirmation tick required, cancel keeps it, quizzes moved to the chosen tab, none deleted, results untouched), tabs kept after refresh, after signing out and in, and in a second browser; quiz table sorted by title both ways, question count, tab, created date and grade, search + grade + status filters combined with sorting, Open/Close still act on the right quiz after sorting; Student history sorted by name, roll (numeric), section, overall and average % with empty values last in both directions, quizzes attempted, last submitted, search + sort, keyboard sorting, and one student's attempts by %, date and quiz; settings refuse a decimal limit and save 6-A = 5; the student form shows "roll numbers 1 to 5", accepts 1 and 5, refuses 6, 0, -2, 2.5, letters and empty, will not continue with 6, re-checks when the section changes, accepts 6 after the limit is raised to 8 (fresh settings, no reload), blocks starting a quiz after the limit is lowered to 4, the quiz page itself refuses a roll above the limit and creates no attempt, a submit is refused after the limit is lowered (answers kept, attempt unchanged) and succeeds once it is raised; existing records untouched. Rules: rolls 1 and 40 accepted for a limit of 40, 41, 0, 07, -3 and 4.5 refused, other sections' limits used, no limit when none is set or the settings document is missing, submit refused above a lowered limit and allowed after it is raised; only the teacher can change tabs or move quizzes.
- **Phase 3 follow-up (87 + 5 checks), plus every browser suite above re-run after it:** no *Uncategorized* tab; quizzes without a tab are listed under *All quizzes* with "—"; Rename and Delete are visible next to the tab name; with 15 tabs the row scrolls sideways (overflow-y hidden, mouse wheel scrolls it sideways, no page-wide scroll); the shorter dialog texts; skeleton placeholders appear on the student page and the dashboard while Firestore is held back for 2.5 seconds and are replaced by the real content, and the quiz and result pages start with a skeleton. The security rules did not change in this round, so that suite was not re-run.
- **Pages (9 + 4 checks), plus every suite above re-run after it:** Results with 342 records shows 1–50, Next shows 51–100 with different records, Previous returns to the same 50, sorting by name orders all 342 records (checked against the database), the summary appears only when asked and then counts every record; a section of 122 records has 3 pages and the last has 22, a search finds matches on every page; Quizzes show 50 per page, Last page shows the rest, sorting returns to page 1; Student history shows 50 students per page and Next shows the rest; the page buttons fit a 390px phone screen. On the emulator the first Results page appeared in about 0.6 seconds.
- **Netlify:** the Phase 2 suite (49 checks) was run again through Netlify's local server (`netlify dev`) with `netlify.toml` after these changes, and all passed. (The version 2 suite passed there in the version 2 round.) `/data/…`, `README.md` and `firestore.rules` return 404.

**Not tested:** the live Firebase project (only the emulators), real phones
and tablets (only a phone-sized browser window), Safari and Firefox (only
Chromium), and whether Firestore's live service asks for an index for any
query (the emulator never does).

### Testing on your own computer with the emulator

```bash
firebase emulators:start --only firestore,auth
# in another terminal, from the classroom-quiz folder:
python3 -m http.server 5000      # or: netlify dev
```

Open `http://localhost:5000/index.html?emulator=1`. The `?emulator=1` switch
works only on localhost and is remembered for the browser tab.

---

## 9. Troubleshooting

| Problem | Fix |
|---|---|
| "Anonymous sign-in is not enabled" | Do step 3.1. |
| Teacher sees **Access denied** | Create `teachers/{UID}` (step 3.3). The UID is shown on that screen. |
| "You do not have permission" everywhere | The rules are not published, or the teacher document is missing (steps 3.3 and 3.4). |
| "The free daily database limit has been used up" (or *Quota exceeded* in the console) | The Spark plan's 50,000 reads a day are used up. Everything works again after midnight Pacific time (the message shows the local time). Students' answers are saved on their device and on the server; afterwards, submit any stuck quizzes with **Submit for the student**. To never hit the limit, switch the Firebase project to the Blaze plan and set a small budget alert: the same free amounts apply, and 100,000 extra reads cost about US$0.06. |
| "The query requires an index" | Not expected (no index is needed), but if it happens, open the link in the error message to create the index, wait a few minutes, and press Refresh. |
| Students see "There are no quizzes for Grade 6" | Open the quiz on the **Quizzes** tab, check it is not archived, and check its grade matches the student's grade. |
| A student's grade or section disappeared | It was removed in School settings. The student is asked to choose again; their old records are unchanged. |
| The print preview has extra text at the top and bottom | Turn off *Headers and footers* in the print dialog. |
| A student is blocked with "already started on another device" | Someone used their roll number, or they switched devices. Open that record and press **Allow retake** (the old attempt is kept). |
| A student's computer crashed mid-quiz | On the same computer and browser, they can continue where they left off. On another device, use **Allow retake**. |
| Submissions show **Needs regrading** | The answer key changed. Press **Grade all eligible**. |
| "Powered by Netlify" or a Netlify bar appears | It is not in this site's code. On deploy previews and branch deploys Netlify adds its **Netlify Drawer** toolbar: you can turn it off in your Netlify site settings (look for **Netlify Drawer** or the deploy-preview toolbar setting; the menu name has changed between Netlify versions). A Netlify-branded page appears only when Netlify itself shows a default error page (for example a site that failed to deploy); this site has its own `404.html`. The live production address shows no Netlify branding. |

---

## 10. Version 2.0: changes and upgrading

### What changed

- Student homepage with remembered details, a quiz list for the student's grade and a status per quiz; switching students on shared devices.
- Every question must be answered before submitting (page and security rules).
- More screenshot and copying deterrents (hide on focus loss and screenshot keys, watermark, no selection), clearly described as deterrents.
- The EES logo links to the student homepage on every page; the teacher pages have a separate "Teacher dashboard" link.
- Unlimited quizzes with unique IDs; adding never replaces a quiz unless you choose *Replace*. (Version 1 used the lesson id as the quiz id, so lessons with the same id in different files replaced each other; that is why only three quizzes seemed to fit.)
- JSON format 2.0 with `grade`; grade-based quiz visibility, enforced by the rules when a quiz is started.
- Merging several lessons into one quiz, with lesson information kept on every question.
- Quiz management: search, grade filter, badges, edit, archive, delete.
- Sections per grade in School settings.
- Results by grade → section → quiz, paging, selection and bulk actions.
- Review states (pending, accepted, declined) with timestamps; per-record and bulk grading.
- Combined print/PDF of many students; individual print.
- Archive and restore; backup export and import with duplicate detection.
- Student history; allow retake keeps the old attempt.
- Analysis by grade, section, quiz, student, question and lesson, with date filters.

### Upgrade steps (no data is deleted or rewritten)

1. **Publish the new `firestore.rules`** (step 3.4). This must be done, otherwise new quizzes cannot be read by students and archive, review and restore are refused.
2. Upload the new files to GitHub (replace the old ones). Netlify publishes them automatically. Students get the new version on their next visit.
3. Sign in to the dashboard, open **School settings**, check the sections of each grade, and press **Save settings** once. (Until then the old shared section list is used for every grade, so nothing breaks.)
4. Your existing quizzes, attempts and results keep working as they are:
   - Version 1 quizzes keep their questions inside the quiz document and are read from there. They have no grade, so every grade sees them until you set one with **Edit**.
   - Old attempts have no review status; they show as *Pending review*.
   - Nothing is migrated automatically, and no old document is changed until you edit it.
5. Optional: to move a version 1 quiz to the new storage, add its question-bank file again and choose *Replace*. Its results then show *Needs regrading*.
6. Optional: delete the old composite index on `attempts` (`quizId`, `startedAt`) under **Firestore → Indexes**. It is no longer used.

Version 1 links still work: `index.html`, `quiz.html`, `dashboard.html` and
`result.html?id=…` keep their names.

### Phase 2 (reports, history, polish)

- **Student history** is a tab on the dashboard, next to Results, with search and printing.
- **Reports** are grouped by student (grade + section + roll), with overall percentage and average quiz percentage, and clear "Not counted" notes. The individual quiz report puts the summary first and lays questions out one by one.
- **Two CSV exports:** summary (one row per attempt) and detailed (one row per question).
- **Look and feel:** shorter help texts; one height for buttons and fields; the same corner radius, badge and status colours everywhere; table rows highlight on hover; menus stay on screen on phones; a bug that made the Results page scroll sideways on tablets is fixed.
- **No data changes:** Firestore collections, documents and security rules are unchanged. Just upload the new files.

### Phase 3 (quiz tabs, sortable tables, roll number limits)

- **Quiz tabs:** see *Managing quizzes* in section 4. Tabs are stored in `settings/quizCategories`; each quiz has a `categoryId` field. Tab edits run in a transaction so two open dashboards cannot overwrite each other.
- **One sorting system:** `js/tableSort.js` is used by Results, Archive, Quizzes and both Student history tables. Numbers sort as numbers, dates by time, text naturally (Lesson 2 before Lesson 10); empty values always go last; headings can be sorted with the keyboard (Tab to the heading, then Enter).
- **Student history:** every data column sorts (student, roll, grade, section, quizzes, counted, overall %, average %, and a new *Last submitted* column), and so does one student's list of attempts (quiz, name used, submitted, status, marks, %, left).
- **Roll number limits:** the *Students* number of a section in School settings is now enforced. With 40, roll numbers 1 to 40 are accepted; 0, 41, negative numbers, decimals, letters and empty values are refused with a message such as "Invalid roll number. This section allows roll numbers from 1 to 40." It is checked while typing, when the details are saved, when a quiz is started (with settings read fresh) and again before the quiz is submitted, and **the security rules check it too** when an attempt is created and when it is submitted. Lowering a limit never changes or deletes existing records; a student above the new limit cannot start or submit until the teacher raises it or the student corrects the roll number, and their saved answers are kept meanwhile.
- **Pages and faster loading:** Results, Archive, Quizzes and Student history show 50 rows per page with First / Previous / page numbers / Next (and Last where the total is known). Results and Archive read only the page on screen from Firestore; see section 7 for how sorting and searching still cover every record. Results for the records on a page are fetched in parallel instead of one query after another, which also speeds up Student history and Analysis.
- **Follow-up:** the *Uncategorized* tab was removed (those quizzes show under *All quizzes*); the tab row scrolls only sideways; Rename tab and Delete tab are buttons next to the tab name; helper texts and confirmation messages were shortened; pages show grey skeleton placeholders instead of a blank screen or spinner while data loads.
- **Upgrade:** publish the new `firestore.rules` (section 3.4). No data migration and no index are needed. Roll number 0 is no longer accepted for new attempts.

### Design overhaul

- **Teacher sign-in:** a two-panel sign-in page with a Show password button and the Forgot password link beside the field.
- **Dashboard layout:** a sidebar groups the pages (Records: Results, Student history, Analysis · Content: Quizzes · Data: Archive & backup, School settings). Each page has a title and a one-line description. On phones and tablets the sidebar becomes a scrollable bar at the top.
- **No browser-default controls:** every dropdown and date field is a styled control (`js/controls.js`) with keyboard support (arrow keys, Enter, Escape, first-letter search). Checkboxes, radio buttons and file pickers (with drag and drop) are styled too. The real form fields stay in the page, hidden, so nothing else changed.
- **Less on one screen:** Analysis is split into Overview, Sections, Quizzes, Students and Questions & lessons. School settings puts grades on the left and Add grade, pass mark and Save on the right. The result page keeps Accept, Decline, Print and Student history in view and moves the rest into a More menu.
- **Teacher login in the header:** the student pages have an About link and a Teacher login button at the top right. On phones About becomes an icon, and on very small phones both do.
- **Icons:** every button, link button and menu item gets a Font Awesome 6.5.2 icon (loaded from cdnjs) chosen by `js/icons.js` from its label, so new buttons get one automatically. Add `data-icon="name"` to a button to pick an icon, or `data-icon="none"` for no icon.
- **Typography and spacing:** headings use Plus Jakarta Sans and text uses Inter (Google Fonts), with more space around cards, fields and pages.
- **Micro-interactions:** buttons lift and press, arrows nudge on hover, menus and dropdowns pop in, dialogs rise in and tab panels fade in. All of it is turned off for people who choose reduced motion on their device.
- **About page and credit:** `about.html` describes the site and credits the creator with a link to https://www.instagram.com/mainaliukesh.143783333/. The same credit is in the footer of the student pages and on the teacher sign-in page.
- **Alignment:** every filter has a label above it, so fields and buttons in a row line up; rows that mix text and buttons are centred on one line.

---

## 11. Version 3.0: Admin and teacher roles

### In short

- There is **one Admin** with full access, and any number of **teachers**.
- The Admin creates teacher accounts on the **Add teacher** page: name, username, first password, and the grades and sections the teacher works with. Teachers sign in with their **username** (the Admin can also use their email).
- Teachers see only their own classes and manage only their own quizzes. For anything else (correct a student's name, print or export records, archive, delete) they send a **request** to the Admin from the **Requests** page, a record's **Ask the Admin…** menu, or a student's **Request a change** button.
- Every student gets a **permanent student ID**. A name change or a move to another class keeps all their quiz records together, and the old name is remembered.
- New pages: **Overview** (totals and recent activity), **Student record** (was Student history), **Requests**, **Add teacher** (Admin), **Help** (both roles, with keyboard shortcuts).
- Wide tables (Results, Quizzes and others) have **‹ ›** buttons above them for scrolling sideways.

Everything still runs on the **free Spark plan**: no Cloud Functions, no
server, no new paid services.

### Upgrade steps for an existing site (do them in this order)

1. **Publish the new security rules.** Firebase console → **Firestore Database → Rules** → replace everything with the new `firestore.rules` → **Publish**. (Or `firebase deploy --only firestore:rules`.)
2. **Upload the new website files** to GitHub as usual. Netlify publishes them by itself.
3. **Check two Authentication settings** (Firebase console → **Authentication**):
   - **Sign-in method**: *Email/Password* and *Anonymous* stay **enabled**.
   - **Settings → User actions**: *Enable create (sign-up)* stays **ticked**. The Admin's browser uses it to create teacher accounts. An account made by anyone else this way gets no access, because it has no staff document.
   - **Settings → Authorized domains**: your Netlify address is still in the list.
4. **Become the Admin.** Open `/dashboard.html` and sign in with your existing teacher email and password. The page asks for your name and shows **Make this account the Admin**. Press it. This works only once and only for an account that existed before the upgrade. If you had more than one teacher account, the first one to press it becomes the Admin; the others see "Account not set up" and should get new accounts from **Add teacher**.
5. **Link existing results to students (one time).** Go to **Student record**. A yellow box says *One-time setup*. Press **Link existing results**. It creates a student record for every grade + section + roll number found in your results and archive (using the newest name) and links their quizzes to it. Nothing is deleted. It is safe to press again.
6. **Add your teachers** on **Add teacher**, and give each one their username and password privately.

Your quizzes, results, archive, settings and quiz tabs are all kept. Quizzes
made before the upgrade show **"Admin (older quiz)"** as their creator: only the
Admin can edit them, and teachers still see their results for their own
classes. They are **not** given to any teacher automatically; when deleting a
teacher, the Admin can choose to move that teacher's quizzes to the Admin.

### What each role can do

| | Admin | Teacher |
|---|---|---|
| Overview | Whole school | Own quizzes and classes |
| Results, Analysis, Student record | All grades and sections | Only assigned grades + sections |
| Grade, accept / decline, allow retake | Yes | Yes, for their classes |
| Create quizzes | For any grade, any or all sections | Only for their own grades and sections |
| Edit, open/close, archive, delete a quiz | Any quiz | Only quizzes they created |
| Rename or move a student, edit records | Yes | No (request) |
| Print, export, archive, delete records | Yes | No (request) |
| Archive & backup, School settings, Add teacher | Yes | Not shown, and blocked by the rules |
| Requests | Approve, decline, do it now, or approve with a one-time permission (7 days, print or CSV only) | Send and follow their requests |
| Help | Admin guide | Teacher guide |

A teacher who tries a blocked action sees: *"You don't have permission to
perform this operation. Please contact the Admin."*

### How the security works (for the technically curious)

- **Roles live in `teachers/{uid}`, which only the Admin can write.** A teacher cannot change their own role, classes or status. The rules check the role and status on every read and write. The page also removes Admin-only tabs for teachers, but that is only for convenience: typing an Admin page address or changing the code gives no extra access.
- **Teacher queries must name a grade and a section** they are assigned to, so a teacher can never list another class's attempts, results or students. This was tested by calling Firestore directly from a teacher's browser.
- **No passwords in Firestore and no password checks in JavaScript.** Teacher accounts are normal Firebase Authentication accounts. The username is only a pointer to that account's sign-in address (`usernames/{username}`), which never receives mail.
- **No Admin SDK or Admin credentials in the website.** Without Cloud Functions, the browser cannot change another person's password or delete their sign-in account. So:
  - **Create teacher**: the Admin's browser creates the account in a separate, temporary Firebase connection, so the Admin stays signed in.
  - **Reset password**: a new sign-in account is created with the new password, and the teacher's profile (same teacher ID, same quizzes and classes) moves to it. The old sign-in stops working at once, because it no longer has a staff document.
  - **Delete teacher** removes their staff document and username, so they can no longer sign in. Their quizzes and records are kept.
  - The old, unused sign-in accounts stay listed in **Authentication → Users**. They have no access. You may delete them there if you want a tidy list.
  - With Cloud Functions (needs the paid Blaze plan) these could be done in place. It is not needed.
- **Students** cannot register a roll number that is already taken (an index document can be created only once), cannot use a different name than the registered one when they start a quiz, and cannot read other students.
- **One-time permissions** (print / CSV) are shown only to that teacher and expire after 7 days. They only allow printing or downloading records the teacher can already see.
- **Activity log**: creating, editing and deleting teachers, quiz changes, record archive/delete and request decisions are written to `activity`. Only the Admin can read it, and nobody can edit or delete it.

### Keyboard shortcuts (dashboard)

Press **G**, let go, then a letter: **O** Overview, **R** Results, **S** Student
record, **A** Analysis, **Q** Quizzes, **E** Requests, **H** Help, and for the
Admin **T** Add teacher, **B** Archive & backup, **C** School settings. Also
**/** search, **[** and **]** previous and next page, **?** shortcuts list,
**Esc** close. They never work while typing in a box, while a dialog is open,
or with Ctrl, Alt or Cmd held, so they do not clash with browser shortcuts.
Student quiz pages have no shortcuts.

### Testing done for version 3.0

- **123 security-rule tests** on the Firebase emulator: Admin setup only once, teachers cannot promote themselves or change their classes, teachers read only their classes, disabled teachers are blocked, students cannot duplicate a roll number or use another student's name, retakes, requests, activity log, archive is Admin only.
- **Browser tests** of the real pages against the emulator: first Admin setup; creating teachers (and rejecting a duplicate username); teacher sign-in with a username; teacher sees no Admin tabs and cannot open them by address; teacher sees only their classes' results; direct Firestore calls from a teacher's browser are refused for other classes, teacher list, settings, the archive, renaming students and self-promotion; teacher quiz only for their sections; student registration, name filled in on another device, attempt linked to the student ID; one-time linking of old results; Admin rename and class move (name shown on the result page, old name kept); request approve and complete; scroll buttons; keyboard shortcuts; deactivated teacher blocked; password reset (old password refused, new one works); teacher retake; teacher has no Print, Archive or Delete on a record.

---

## 12. Version 3.1: teacher grading, new Overview, help search, live updates

### What changed

- **Teachers grade their own students directly.** No request to the Admin. On **Results** (Grade all eligible, or tick and Grade), on the full record page (Grade now / Recalculate), and now also on **Student record**: open a student and press **Grade N tests**, or use the ⋯ menu of one test (Grade now, Accept, Decline, Mark pending review). Older results saved without a grade and section (from earlier versions) can now be read and regraded by the class teacher too.
- **Answer sheets from the Student record.** Open a student and press **Answers** next to any test: a window shows every question, the student's answer, the correct answer, the result and the marks, with a link to the full record. Teachers see this for their own classes. If a quiz was deleted, the full record page now still opens and shows the answers saved when it was graded (before, it could fail with a permission error for teachers).
- **New Overview page.** In order: a greeting with quick links; **Needs your attention** (tests waiting for grading, students taking a quiz now, requests), or *All caught up*; four key figures; **Classes**, one card per grade with a row per section showing students, completed tests and tests to grade, with **Grade / Results** and **Students** buttons that open exactly that section; then recently submitted tests, recent quizzes and (Admin) recent activity. It works on phones too.
- **Help search.** A search box at the top of Help filters the topics as you type and suggests the best matches (arrow keys and Enter open one). Ready-made searches such as *Grade tests*, *Answer sheet*, *Reset password* sit under the box. The **/** key jumps to the box.
- **Live updates, no refresh.** The dashboard and the record page update by themselves when a student starts or submits a quiz, when someone else grades or reviews, when a quiz, setting, student or request changes. A **Live** label at the top right shows the connection. An update never closes an open menu or dialog: it waits until you close it. The Refresh buttons still work.
- Printing and exporting records stay with the Admin (teachers can still ask with a request), as before.

### Upgrade steps (from 3.0; nothing is deleted or rewritten)

1. **Publish the new security rules.** Firebase console → **Firestore Database → Rules** → replace everything with the new `firestore.rules` → **Publish**. Changed: `results` (teachers can regrade older results of their own classes) and the new `live` collection (live-update signals). Until you publish, the site works but teachers' pages won't update live when someone else grades.
2. **Upload the new website files** to GitHub as usual. Netlify publishes them by itself.
3. Nothing else. **No index is needed** for live updates. `firestore.indexes.json` lists one *optional* index that only makes a teacher's "Recently submitted" list on the Overview read fewer documents; skip it unless that page feels slow. (To add it: Firebase console → **Firestore Database → Indexes → Composite → Create index** → collection `attempts`, fields `grade` Ascending, `section` Ascending, `submittedAt` Descending. Or `firebase deploy --only firestore:indexes`.)

### How live updates reach teachers

Each class has a tiny signal document, `live/{grade_section}`. Whoever grades, reviews, archives, restores or deletes records of a class touches it once per action (not once per record). Teachers' pages listen to the signal of each of their classes, so they update when the Admin or another teacher changes their class. Student starts and submissions are noticed directly. The rules let only the Admin and that class's teachers read or touch a class's signal, and it holds nothing but a time and who touched it.

### Testing done for version 3.1

- **44 security-rule tests** on the emulator for the changed parts, including the `live` signals (only the Admin and the class's teachers can read or touch them, with server time and their own id, no extra fields, no listing): teacher grades and regrades their own class, cannot grade or relabel another class, disabled teachers and students cannot write results, older results without grade/section readable and regradable only by the class teacher, reviews, and every live-update query (allowed for the right class, refused for other classes, unfiltered lists and students).
- **Browser tests** of the real pages against the emulator: teacher Overview class cards and Live label; answer sheet window; grading from Student record; a student starting and then submitting appears on an open Results page without refresh; "taking a quiz now" on the Overview; an open record page updates when the Admin grades it; with two browsers, a teacher's Results, Student record and Overview update when the Admin grades or accepts their class, and the Admin's record page updates when the teacher grades; Help search, Enter, suggestion chips and no-match message; Overview Grade button opens that section's results filtered to *needs grading*; Students button opens that section; settings, new student, new quiz and new request appear live; student pages still load.

## 13. Version 3.2: time limits, Live Classroom Mode, new student record

### What changed

- **Test duration (time limits).** When adding quizzes there is a new **Test duration** field: quick choices (No time limit, 15, 30, 45, 60 min) or any number of minutes (1 to 600). **Edit** has the same field, so a timer can be added to an older quiz, changed or removed. The quiz list shows each quiz's limit (for example *30 min* or *No limit*), and so does the import check table and the student's quiz list.
- **The student timer.**
  - It starts when the student presses **Begin quiz**, not when the instructions page opens. The start time is the **server's** time, saved once in the attempt (`timerStartedAt`), together with the limit (`timeLimitMin`, copied from the quiz when the attempt is created).
  - The time left is worked out from those two values on every tick, never by counting ticks. The device clock is corrected by measuring the server clock at the start and after every reload, so refreshing, reopening, a sleeping tab or a wrong device clock never gives extra time.
  - A countdown sits at the top right (bottom centre on phones). It turns amber in the last 5 minutes (20% for short quizzes) and red in the last minute, with a short warning at 5 and 1 minutes.
  - At zero the answers are locked and the quiz is submitted automatically, with unanswered questions too (*Auto-submitted* shows on the record). It is sent once: a second submit is refused by the rules and the page checks the server instead. If the internet is down, the page keeps the answers on the device and keeps trying (and tries at once when the connection is back).
  - If a student closes the quiz and comes back after the time ran out, the quiz is submitted straight away. If they never come back, the record shows **Time up**, and a teacher or the Admin can press **Submit (time is up)** in its ⋯ menu (Results or Student record); the answers saved before the deadline are submitted as they are.
  - Quizzes without a duration work exactly as before (every question must be answered, no timer).
- **Live Classroom Mode (teachers and Admin only).** On **Quizzes**, press **Start Live Classroom** (lists every quiz you may open, including the Admin's quizzes for your classes) or **Live** on a quiz row. It opens a full-screen presentation view: one question at a time, large answer cards, and the answer is checked the moment it is chosen: green with *Correct!*, or red with *Incorrect!* and the correct answer in green. **Try again**, **Reveal answer / Hide answer**, **Show explanation** (only when the question has one), **Previous / Next**, numbered question dots, a progress bar, a summary at the end, a **Fullscreen** button and an optional activity timer that only counts down. Keys: ← → move, 1–4 or A–D choose, R try again, S reveal, E explanation, F fullscreen, Esc exit. Answers are checked with the same function that grades students (`isCorrectAnswer` in `js/grading.js`), so both always agree. **Nothing is written to Firestore**: no attempt, submission, result, grade, review, statistic or quiz change; it only reads the quiz and its answer key, which the rules already allowed.
- **Student record redesigned.** A profile header with a round avatar, the name, and chips for Roll, Grade, Section and ID, with **Edit details, Print, Export, More** (Admin) or **Request a change** (teachers) at the top right. Five coloured key figures (Quizzes attempted, Marks, Overall, Average, Passed) with bars that turn green or red against the pass mark. The quiz history table shows a Score column (percentage, marks and a bar), clear status pills (Pass, Fail, Needs grading, In progress, Time up, Accepted, Pending review, Auto-submitted) and pages when there are many records. Only this view changed; the sidebar and other pages did not.
- **Account card in the sidebar.** The account area stays at the bottom left, now as a compact card with a round avatar, the name, the role with an icon, and an **Account** button with an arrow that opens the same menu (Change my password, Sign out). On narrow screens it shrinks to the avatar and the Account button in the top bar.
- **"All sections".** Wherever a quiz's or a teacher's sections are listed, a grade whose every section is chosen now reads **All sections** (for example *Grade 6: All sections*). It is worked out from the current School settings each time, so it follows sections being added, removed or renamed. Only the text changed: stored assignments and filtering are exactly as before.
- **Bulk actions on Student record (Admin).** Each student row has a tick box; the header box selects the whole page and **Select all … shown** selects every student matching the grade, section and search. The selection stays while you page, sort or search. A blue bar then offers, for all selected students at once: **Register** (students marked *Not registered*, using the name, class and roll number shown; their older records are linked), **Print** records or records with answers, **Export** the student list (CSV), their quiz records (CSV) or a backup (JSON), and under **More**: **Archive quiz records**, **Delete quiz records** (with a backup download offered first) and **Delete students** (their quiz records are kept). Each action asks once, shows progress, is written to the activity log, and reports any student it could not handle (for example a roll number already registered) without stopping the others. **Edit details** stays one student at a time, because name and roll number are unique per student. Teachers do not see the tick boxes; their view is unchanged. The same security rules apply as for single actions (Admin only).
- **Records per page.** Results, Archive, Quizzes, the Student record list and a student's quiz history have a **Show 30 / 40 / 50 / 100 / 150** box next to the page buttons. 30 is the default, each page remembers its choice on that computer, and the range and page count update at once (the first record you were looking at stays in view). Results and Archive still read only one page of records from Firestore at a time; a new page size starts again at page 1 there.

- **Two older glitches fixed.** Opening a student from a link (for example from Results) and pressing **Back** now shows the student list instead of an empty page. On Results, the ⋯ menu no longer closes by itself when clicked right after typing in Search.

### Upgrade steps (from 3.1; nothing is deleted or rewritten)

1. **Publish the new security rules** (Firebase console → **Firestore Database → Rules** → paste `firestore.rules` → **Publish**). Changed: `quizzes` (the duration must be a whole number from 0 to 600) and `attempts` (time limits, see below). Publish the rules **before** uploading the files: until then, starting a timed quiz is refused.
2. **Upload the new website files** to GitHub. Netlify publishes them by itself.
3. Nothing else: no new index, no data migration. Existing quizzes have no time limit until you set one.

### What the rules enforce for timed quizzes, and what they cannot

Enforced by Firestore (cannot be bypassed by changing the page's code):
- the attempt's limit must equal the quiz's duration at the moment the attempt is created, and can never be changed;
- the start time can only be set once, and only to the server's own time;
- for a timed attempt, answers cannot be saved before the timer starts, and are refused when they arrive more than 2 minutes (grace for slow networks) after the deadline;
- a quiz can be submitted with unanswered questions, or marked *auto-submitted*, only when its time is over;
- staff can force-submit only after the deadline plus the grace period, without changing any answer;
- a submitted attempt is locked, so a second (duplicate) submission is refused.

Not possible without a trusted server (Cloud Functions are not used, to stay on the free plan):
- **Nothing submits an abandoned attempt by itself at the deadline.** It is submitted when the student reopens it, or when staff press *Submit (time is up)*. Its answers are frozen at the deadline either way.
- The questions of an open quiz can be read before pressing Begin by someone who knows how to use the browser's developer tools, as before (they never include the answers). The timer only starts at Begin.
- Up to 2 minutes of grace: answers saved within 2 minutes after the deadline are still accepted, so a slow connection does not lose the last answers. The countdown on screen still stops at 0:00.
- The "Time up" label in the dashboard uses the dashboard computer's clock.

### Testing done for version 3.2

All on the Firebase emulators (Firestore + Auth) with the real pages in Chromium:
- **43 security-rule tests** for the new parts: creating timed and untimed attempts (correct, missing or wrong limit, timer started early), starting the timer (server time only, once, never with a device time), saving in time, saving inside and after the grace period, clock sync after the deadline, unanswered and auto submits before and after the deadline, duplicate submit refused, keeping the server's answers after the grace period, staff force-submit (allowed for the class teacher and Admin only after the grace period, never with changed answers, refused for another class and for untimed attempts), untimed regressions (no timer field, every question needed), teacher reviews still allowed, and quiz durations (30, missing, 0 allowed; negative, text and 601 refused).
- **Student timer in the browser**: intro shows the limit and the timer does not run there; the countdown starts at Begin from the server's time; a reload with the device clock set 10 minutes wrong neither resets nor extends the time; amber/red states; automatic submission at zero with the answers given, recorded as auto-submitted, at the deadline; reopening an attempt after the deadline submits it at once; an untimed quiz still needs every answer and submits as before; a teacher sees *Time up* on an abandoned attempt and submits it with *Submit (time is up)*.
- **Live Classroom Mode**: the teacher's quiz picker (own and Admin quizzes for her classes); wrong answer red with the correct answer green and *Incorrect! The correct answer is Keyboard*; explanation; hide and reveal; try again; choosing by key; short answer checked with the same rules as grading; previous/next and question dots keep each answer; progress; fullscreen; activity timer; dashboard shortcuts blocked while open; summary; Esc closes; and a full database comparison before and after showed **no write at all**.
- **Bulk actions**: selecting single rows, a whole page, all 60 shown, keeping the selection on page 2, clearing; registering 3 *Not registered* students at once (3 student records created, badges gone); exporting 2 selected students; archiving the 6 quiz records of 2 students; deleting the 3 quiz records of 1 student; deleting 2 students (confirmation tick required, their quiz records kept); activity log entries; teachers see no tick boxes; no horizontal scroll on a phone.
- **Records per page**: default 30; 50, 100, 150 and 40; cursor paging on Results (1–30, 31–60, change size → 1–50, then 51–100); sorted/filtered view keeps the first row in view when the size changes; search with paging; the Student record list.
- **Duration field**: preset buttons, custom minutes, invalid entry refused, saved on Edit, removed again with No time limit; durations and "All sections" in the quiz list.
- Student record page, sidebar account card and Live Classroom checked on desktop and phone widths (screenshots in `design-preview/v32/`).

## 14. Version 3.3: sharing, student results portal, bulk quiz actions, restore fix

### What changed

- **Restoring a backup no longer breaks student records (bug fix).** After a section's backup was restored, its students showed *Not registered*, their record page was empty although Results had the data, and **Register** made duplicates. The cause: restored quiz records still pointed to student IDs that had been deleted. Now:
  - backups include the students (backup format **2.1**), and restoring re-creates a missing student under their original ID, or links the records to the student who now has that grade, section and roll number;
  - older backups (without students) are linked by grade, section and roll number;
  - records that point to a deleted student are found everywhere (record page, *Not registered* list, **Link existing results**, **Register**), so they are linked instead of duplicated;
  - Student record shows a **Repair student links** banner when it finds such records. One press links everything and reports what it did;
  - **Merge into another student…** (⋯ menu, Admin) moves every quiz record of a duplicate to the right student and deletes the empty duplicate. No quiz record is ever deleted.
- **Bulk actions on Quizzes.** Tick quizzes (or the whole page) and use the bar: **Move to tab…, Open, Close, Set duration…**, and under **More**: **Archive, Unarchive, Share with teachers…** (Admin) and **Delete…**. Each button only acts on the ticked quizzes you are allowed to change; a number on the button shows how many that is. Every bulk action is written to the activity log.
- **Private teacher tabs and sharing.** Tabs are now documents of their own (`tabs/`), with an owner. A teacher's tabs are private to them and the Admin. The owner (or the Admin) can share a tab, or one quiz, with other teachers:
  - permissions: View, Create quiz, Edit own, Edit all, Delete own, Delete all, Manage questions, Move, Publish (open/close), Archive, Manage tab (rename), Share access, View results, Manage results (grade);
  - presets: **Viewer**, **Contributor**, **Editor**, **Manager**, or **Custom**;
  - a quiz's own share wins over its tab's share; removing a tab share removes the access it gave at once; sharing one quiz never gives access to the rest of its tab;
  - a teacher with *Share access* can pass on at most their own permissions; only the Admin can give *Share access*;
  - quizzes keep their **owner** and **creator**, with created/changed dates and who changed them last.
- **Sharing page.** Teachers: **Shared with me**, **Shared by me** and **Activity** (changes to what they can access). Admin: **Shared resources**, **Teacher workspaces** (every teacher's tabs and quizzes, created/changed dates, open or share them without signing in as the teacher), **Access management** (who can use what, filter by teacher and type) and **Activity**. On Quizzes the Admin also gets a **Teacher tabs** menu.
- **Ownership transfer.** **Transfer ownership…** in Teacher workspaces, and deleting a teacher now asks whom their tabs and quizzes go to. The creator is kept.
- **Shared results.** With *View results* a teacher sees every attempt of a shared quiz (Quizzes → ⋯ → **Results**), and with *Manage results* can grade them, also outside their own classes.
- **Student "Check My Results" portal.** When the Admin switches it on, the student homepage shows **Check My Results** (`my-results.html`). A student enters grade, section, roll number and their **8-character access code**, and sees: name and class, completion (assigned, completed, remaining, pending grading, completion %), overall marks and percentage, a chart of their graded quizzes, and every assessment with its status (*Completed and graded, Submitted · pending grading, Started, not submitted, Not attempted*) and score.
- **Student results portal page (Admin).** A global on/off switch; which information students see (each item of the list above separately); visibility per tab, with a default for new tabs and for quizzes in no tab; visibility per quiz (**Follow tab / Always show / Hide (results not released)**, which wins over the tab); and whether totals count hidden assessments (they are never named). Access codes are created, renewed, removed and printed as slips here.

### How a student's summary is worked out

The "Assignment Completion Tracking" document mentioned in the request was not provided, so these rules were used (they are in `js/portalCore.js`, `assignedQuizzes` and `assessmentStatus`):
- A quiz is **assigned** to a student when it is for their grade and section (or all sections), is not archived, and is open or has been opened at least once (`firstOpenedAt`, set by the dashboard). A quiz the student attempted always counts.
- **Completed** = submitted (graded or waiting for grading). **Remaining** = assigned minus completed. **Completion %** = completed ÷ assigned.
- **Overall %** = marks obtained ÷ marks possible over the **graded** quizzes. Quizzes waiting for grading are counted under *Pending grading*, not in the marks.
- Only the latest attempt of a retaken quiz counts. Archived quiz records do not count.
- Hidden assessments: with *Only assessments students can see* they are left out completely; with *Every assigned assessment* they count in the numbers but are not listed.

### How the portal keeps answers private

- Students never read quizzes, attempts, results or answer keys from the portal. The dashboard publishes one small summary per student to `studentPortal/{id}`, containing only what the Admin allowed: titles, categories, statuses, marks and percentages. It never contains questions, answers, answer sheets or teacher notes.
- The document ID is a SHA-256 hash of the grade, section, roll number and the student's access code, so it cannot be guessed without the code. The rules refuse listing, so nobody can browse summaries.
- The rules only allow reading a summary while the portal is **on** and the summary belongs to the current **settings version**. Switching the portal off, or saving new settings, locks every old summary at once, even for someone who saved the link.
- The access code stays in the page's memory only (never in localStorage). The page waits longer after each wrong code.
- Summaries are refreshed by the dashboard: after **Save and publish**, with **Publish latest results now**, and automatically about a minute after a submission or grading is seen by an open dashboard (Admin, or the teacher for their classes). Teachers can publish for their own classes; only the Admin manages codes and settings.

**Limits (no server on the free plan):** a summary is only as fresh as the last time a dashboard published it (a student who submits while no dashboard is open sees it after the next publish); the wait after wrong codes is in the page and can be skipped by someone using developer tools, but with 31⁸ (about 850 billion) possible codes per student guessing is not practical; anyone holding a student's slip can see that student's summary, so slips should be handed out privately and renewed if lost (**New code** stops the old one at once).

### Upgrade steps (from 3.2; nothing is deleted)

1. **Publish the new security rules** (`firestore.rules`) **before** uploading the files. New: `tabs`, `staffDirectory`, `studentPortal`, `portalKeys`; changed: `quizzes`, `quizContent`, `answerKeys`, `attempts`, `results`, `activity`.
2. **Add the new index**: deploy `firestore.indexes.json`, or create it in the console (Firestore → Indexes → Composite: collection `activity`, `visibleTo` *Array contains*, `at` *Descending*). Until it is built, a teacher's Activity list still works, just unsorted on the server.
3. **Upload the website files** to GitHub (Netlify publishes them).
4. **Sign in as the Admin once.** Your existing quiz tabs and every teacher's tabs are copied to the new `tabs/` collection with the same IDs, so every quiz stays in its tab. The old lists are kept untouched.
5. If you restored backups before, open **Student record**: if the **Repair student links** banner shows, press it once.
6. To use the portal: open **Student results portal**, choose what students see, choose each grade under **Access codes** and press **Create codes for … students without one**, print and hand out the slips, switch it on and press **Save and publish**. It stays off until you do.

### Notes on the security design

- Quiz titles stay readable by all staff (Results and the record pages need them). Questions, answer keys, edits, deletions, results and grading follow the permissions above, in the rules.
- Owning a tab gives no rights over other teachers' quizzes inside it; they need to be shared too.
- A teacher whose access to a shared tab was removed can still move their own quiz out of it, and nothing else.
- Only a quiz's owner (or the Admin) can change its grade and sections.
- Firestore rules may evaluate at most 1000 expressions per request, so teachers' bulk actions are sent in small batches (10 quizzes, 3 for deletes); the Admin's in large ones. This only affects speed.

### Testing done for version 3.3

- **83 security-rule tests** on the Firebase emulator, including the spec's scenarios 1–7 (creating in a shared tab, inherited and overriding quiz shares, revoking a tab share, a direct quiz share not opening its tab, private tabs, Admin access to every tab), teacher sharing limits (subset of own permissions, one teacher per write, no *Share access* from teachers), moves between tabs, bulk batches of 10 updates and 3 deletes, shared results (view and grade), the activity log, the staff directory, the portal (off, wrong version, listing refused, teachers publish only their classes, codes Admin-only) and restore/transfer writes.
- **31 browser checks** on the emulators with the real pages in Chromium (screenshots in `design-preview/v33/`):
  - **Restore, with the real Grade 6 CHOOYU backup file** (61 records, 21 students, rolls 1 and 2 already registered again): the preview reported 19 students to register again and 5 records to link; after the import there were 21 students, no duplicates, all 61 records linked, and the misspelt names (roll 7, roll 15) resolved to the most used spelling; importing the same file again added nothing; a student's record page showed their quizzes. **Repair student links** re-registered two deleted students under their old IDs and the banner disappeared.
  - **Tabs and bulk actions**: older tabs migrated with the same IDs; time limit set on 3 quizzes at once; a quiz moved to another tab; the Admin's *Teacher tabs* menu.
  - **Sharing**: a tab shared with a teacher as Contributor (saved permissions checked); the teacher sees it under *Shared with me* and does not see another teacher's tab; the teacher's new private tab appears in the Admin's *Teacher tabs*; all Sharing sub-pages render.
  - **Portal**: codes created; switched on and published; published summaries contain no questions, answers, answer sheets or notes; the homepage card appears; a wrong code is refused; the right code shows the dashboard (desktop and phone, no sideways scrolling); the code is not stored on the device; switching the portal off locks it even with the right code.

## 15. Version 3.4: opening per section, bulk share for teachers, resizable columns

### What changed

- **A quiz opens only for the sections of the teacher who opened it (fix).** Before, a quiz had one open/closed switch. If teacher A (Grade 7, sections M and L) shared a quiz with teacher B (sections C and D) and B pressed **Open**, the quiz opened for A's sections M and L, and B's own students could not take it. Now:
  - a quiz keeps the list of sections it is open for (`openSections`) and the sections it was ever opened for (`openedSections`, used by the portal for "assigned");
  - a teacher's **Open** and **Close** add or remove only their own sections of the quiz's grade. The quiz's owner opens it for their sections that the quiz is for; a teacher it is shared with (with *Publish*) opens it for their own sections;
  - the owner can also close any section. The Admin's **Open** opens the quiz for all of its sections, and **Close** closes it everywhere;
  - each teacher sees *Open* or *Closed* for their own sections, with *Open in …* listing them. The Admin sees which sections are open;
  - students only see and start a quiz that is open for their own section, and the security rules refuse an attempt from any other section;
  - changing a quiz's grade closes it. Quizzes from before 3.4 keep working: they count as open for their sections until someone opens or closes them.
- **Teachers can share in bulk.** Tick quizzes on **Quizzes** and use **More → Share with teachers…**. It shares with one teacher at a time, can only give permissions you have yourself, and skips (and names) quizzes you may not share.
- **Teachers see their colleagues in the share dialog** as soon as the Admin has signed in once with 3.4.
- **Less text on screen.** Page subtitles, card descriptions and most hints are gone. Everything is still explained under **Help**.
- **Resizable columns in every table** (Results, Student record, Quizzes and all others). Drag the right edge of a column header. Widths are kept per table on this device (in the browser's storage, nothing goes to the database). Double-click an edge to reset that table. The arrow keys resize a focused edge too. Printed pages are not affected.

### Upgrade steps (from 3.3; nothing is deleted)

1. **Publish the new security rules** (`firestore.rules`) **first**. Until you do, opening and closing quizzes from the new pages fails. There is no new index.
2. Upload the website files to GitHub (Netlify publishes them).
3. Sign in as the Admin once (this updates the list of teachers used by the share dialog).

### Testing done for version 3.4

- **105 security-rule tests** (83 from 3.3, updated, plus new ones): a teacher opens and closes only their own sections, a shared teacher cannot open other sections, the owner may close any section, `active` must match the open sections, an old-style "active only" change is refused, attempts from a section the quiz is not open for are refused, and older quizzes still work.
- **54 browser checks**: the 3.3 checks again, plus per-section opening (owner and shared teacher, which students see the quiz, the Admin's view, closing an older quiz), teacher bulk share with a skipped quiz, and resizable columns (dragging widens a column without sorting, widths survive a reload, double-click resets, clicking a header still sorts, other tables have handles).

## 16. Version 3.5: column picker, floating menus, tidier Quizzes table

### What changed

- **Choose the columns of every table.** A **Columns** button sits above each table (Results, Student record, Quizzes and the others). It starts collapsed with every column shown. Press it to see one pill per column and tap pills to hide or show columns. **Show all** brings them back, and the last visible column cannot be hidden.
- **Saved to the account, not the device.** Hidden columns and column widths are saved for each staff member in `userPrefs/{uid}`, so a teacher sees the same layout on any computer. A copy is kept on the device so tables look right straight away. Widths saved on a device with 3.4 are moved to the account at the first sign-in.
- **⋯ menus are no longer cut off.** Row menus inside tables now float above the page. They open downwards, or upwards near the bottom of the screen, and follow their button when the page or table scrolls.
- **Tidier Quizzes table.** Each cell now holds one thing:
  - **Quiz**: the title only (the quiz ID shows when you point at it, and search still finds it); merged quizzes add a quiet "N lessons merged" line;
  - **Grade** and **Sections** are separate columns;
  - **Status** is just *Open* / *Closed* / *Archived*, and **Open in** lists the open sections (sections opened by another teacher are greyed);
  - the time limit is in **Time**, and sharing (number of teachers, or your access to a shared quiz) is in **Access**.
  Any of these can be hidden with **Columns**.
- The "More columns" label next to the table scroll buttons is gone.
- **Simpler Quizzes toolbar.** One row: search, then Grade, Owner (or Show) and Status without labels, then icon buttons for Refresh, scrolling the table, Columns and a **⋯** menu for the open tab (Share, Rename, Delete, plus who owns it and who it is shared with). The tab heading row is gone; the tab itself shows the name and count. **Columns** is an icon that opens a small pop-over of pills.
- **Short section codes.** Where a table cell lists several sections (Quizzes *Sections* and *Open in*, the teachers' classes), long lists show short codes: the first letter, or the shortest start that tells sections apart (CHOOYU and COSMOS become CH and CO). Codes are worked out from all sections of the grade, so they are the same everywhere. Point at the codes or tap them for the full names; widening the column shows the full names automatically.
- **Collapsible sections** where pages have a long stack of them: **Overview** (Classes, Recently submitted, Recent quizzes, Recent activity), **Quizzes** (Add quizzes), **Add teacher** (the form) and **Student results portal** (What students can see, Assessment categories, Individual assessments, Access codes). A chevron next to the title folds the section; the choice is saved to the account. Not added on Results, Student record, Analysis (it already has view buttons), Sharing, Requests, Archive and backup, School settings or Help (it has search and jump links), where it would not help.
- **School settings:** the side cards (Add a grade, pass mark, Save) now start level with the grade cards instead of the heading.

### Upgrade steps (from 3.4; nothing is deleted)

1. **Publish the new security rules** (`firestore.rules`): they add `userPrefs`. Until you do, column choices and folded sections are only kept on the device.
2. Upload the website files to GitHub (Netlify publishes them).

### Testing done for version 3.5

- **115 security-rule tests** (105 from 3.4 plus 10 for `userPrefs`: own layout and folded sections read and saved by teachers and the Admin, nobody reads or writes another person's layout, wrong shapes, extra fields and students refused).
- **100 browser checks** (the 54 from 3.4 plus 46 new). Besides the toolbar (one row, no labels, Columns pop-over, tab menu), section codes (CH, CO, L; tap for full names; full names in a wide column, codes again when narrowed), collapsing (only on the four pages above; folding Individual assessments brings Access codes up; remembered on a second device) and the School settings alignment (desktop and narrow screens), they cover: the picker starts collapsed on Quizzes, Results and Student record; hiding a column hides its header and cells; choices are saved to the account and appear on a second "device" (fresh browser); **Show all**; the last column cannot be hidden; the ⋯ menus on Results, Quizzes and the student list float fully visible, including the last row near the bottom of the screen; widths still survive a reload.

## 17. Version 3.6: fixes from the first class test

### What happened

During the first real class test the project used up the Spark plan's **50,000 free reads for the day**. After that Firestore refused everything: Results and Overview did not load ("Quota exceeded"), students got *"This quiz can no longer be submitted"* (the security rules could not read the settings, so the submit was refused as "permission denied"), and **Allow retake** failed the same way. Most reads came from the dashboard: every progress save of every student was read again by each open dashboard, the Results tab re-read whole classes whenever a student started or submitted, and every return to the dashboard (for example after opening a result) read every student and quiz again.

### What changed

- **Far fewer reads during a test.** Dashboards no longer listen to students' progress saves, only to submissions (one read per submission). Results adds or updates just the changed rows; other refreshes happen at most once a minute (Overview and the student list too, Analysis every 5 minutes). "Taking a quiz now" is a count query every 90 seconds, only while the Overview is open. The student results portal now republishes only the students whose records changed. Students save progress to the server once a minute instead of every 30 seconds (answers are still saved on the device at every click).
- **Local copy on staff computers.** The dashboard keeps what it has read in the browser's IndexedDB, so opening it again reads only what changed. Signing out deletes it.
- **Student list kept on the computer.** The list of students is saved in the browser for each staff account and survives closing the dashboard. When the dashboard opens it reads only students added or edited since last time, plus one count per class (if a student was deleted or moved, that class is read again). Signing out deletes it.
- **Results open in a new tab.** Opening a result no longer reloads the dashboard; **Back** on the result page closes the tab. After **Allow retake** the result page stays where it is.
- **Student record keeps its class lists** (follow-up, 2026-12-01). Grading, accepting, retakes and new submissions no longer make Student record or Results read whole classes again: only the changed records are read (2 reads each), and the student's own records when you open them (each result once).
- **"Taking a quiz now"** is only checked for classes that have a quiz open, and live refreshes of the Overview re-count only the classes that changed.
- **Submit for the student.** A quiz that is still *in progress* can be submitted by its teacher or the Admin: from the row menu on Results, the selection bar (**Submit**), the student record, or the result page. The saved answers are submitted exactly as they are. Use it for the quizzes that got stuck during the test, then grade them.
- **Clear messages.** When the daily limit is used up, staff see *"The free daily database limit has been used up. It starts again at 1:45 PM."* Students see *"The server is busy. Your answers are saved. Keep this page open: it will try again every minute"*, and the page retries by itself.
- **Allow retake** copies the attempt as it is on the server at that moment, so a student who saved an answer a second earlier no longer makes it fail.

### Upgrade steps (from 3.5; nothing is deleted)

1. **Publish the new security rules** (`firestore.rules`): they add *Submit for the student*.
2. Recommended: create the 3 composite indexes from `firestore.indexes.json` (Firestore > Indexes > Composite > Add index):
   - collection `attempts`: `grade` Ascending, `section` Ascending, `submittedAt` Descending;
   - collection `students`: `grade` Ascending, `section` Ascending, `createdAt` Ascending;
   - collection `students`: `grade` Ascending, `section` Ascending, `updatedAt` Ascending.
   They are used by **teacher** accounts only. Without them teachers' dashboards still work: new submissions show within 90 seconds, and their student list is read in full when the dashboard opens. The Admin needs none.
3. Upload the website files to GitHub (Netlify publishes them).
4. For today's stuck quizzes: open **Results**, choose the quiz, select the *In progress* records and press **Submit**, then **Grade**.

### Testing done for version 3.6

- **12 new security-rule tests** for *Submit for the student* (own class and Admin allowed; another teacher, changed answers, someone else's name, missing flag, already submitted and previous attempts refused; students' own saving and submitting unchanged) and the teacher's retake batch.
- **29 new browser checks** on the emulators: the student list kept on the computer (new, renamed and deleted students picked up on reopening; a new student appears live; a teacher keeps only their classes and loses a student moved away; signing out deletes it); result links open in a new tab; Overview "taking a quiz now" from counts; the local copy is created and deleted on sign out; a student starting does not reload Results; a submission appears live for the Admin and for a teacher; *Submit for the student* from the row menu, the selection bar and the result page; retake; a student's normal submit; the "reset by your teacher" message; no page errors.

## 18. Version 3.7: filters, select all, progress in view (2026-12-01)

No security rules or index changes. Nothing extra is read: all filters work on records already loaded.

- **Student record filters.** Next to Grade and Section: **Submitted** (None, 1 quiz, 2 quizzes, …) and **Show** (Has not submitted every quiz, Submitted every quiz, Failed a quiz, Passed every counted quiz, Has a declined quiz, Needs grading, Quiz in progress, Not registered, or *Has not submitted* one chosen quiz). The **Quizzes** column now shows submitted / assigned. A quiz counts as assigned to a student once it was opened for their section (or the student attempted it), the same rule as the student results portal. Retake copies do not count as submitted.
- **Results: select all.** After ticking the header box, the blue bar offers **Select all N** to select every record shown on every page (not only the page of up to 150). Changing a filter now drops selected records that are no longer shown, so the count never exceeds what is shown.
- **Results: Accept all shown / Decline all shown** in **More**, and a new status filter **Failed, not declined**.
- **Progress stays in view.** While the page notice at the top is scrolled out of view, a copy floats at the bottom of the window (Grading 120 of 300…, Declining 50 of 100…). Accept, decline and submit now report progress every 50 records.

Tests: 26 new browser checks with 200 students (`e2e37.mjs`, `seed37.mjs`); the 3.6 suites still pass.

### Minimum time (also 3.7)

Students were clicking random answers and submitting within seconds. Each quiz now has two optional settings, in **Edit** and in the bulk **Set timing…** (formerly *Set duration…*):

- **Earliest submit (min):** Submit stays locked until this long after the student pressed **Begin**. The review page shows "You can submit in m:ss". Reloading the page does not reset it. It must be shorter than the test duration; a timed quiz is still submitted automatically when its time runs out.
- **Each question (sec):** each new question must stay on screen this long before **Next**, **Review and submit**, or a question not seen yet can be opened (the buttons count down). Going back to questions already seen is always allowed.

Stored as `quizzes/{id}.minTimeMin` and `minQuestionSec`. It is checked in the student's browser, so no rules change is needed and it applies at once, also to attempts already started. (A student who knows the browser's developer tools could get around it; the time limit, by contrast, is enforced by the server.)

Tests: 18 browser checks (`e2e37b.mjs`).

### Design touch-ups (also 3.7)

- **Edit quiz** is now a wide two-column dialog (Details | Timing and marks) that fits without scrolling on a normal screen, and stacks on phones.
- **Student record summary** is one plain strip (Quizzes, Marks, Overall, Average, Passed) instead of five coloured cards; explanations moved to Help (*View student records*) and to tooltips.
- **Toolbars.** Quizzes, Analysis, Sharing, Requests, Teachers and the portal tables use one toolbar row: search on the left, unlabeled pickers, then count, columns, refresh and actions on the right. Quiz tabs show no counts or owner names (hover a tab), and the columns button has no "7/13" count. Results and Student record keep their earlier dashboard layout (grade chips, labelled filters); Student record now has Search first and its buttons on a row of their own.

### Follow-up fixes (also 3.7)

- **Scroll arrows are back** above every wide table (‹ ›), and the columns button shows "8/9" again when columns are hidden (not on Quizzes).
- **Student record list** is back to the original filters card (Grade, Section, Submitted, Show, Search, Include archived, Refresh, Add student) with the count and Print/Export above the table; **Results** is back to its original layout with the columns button on its own row.
- **Retake from the student page:** each quiz row on a student's page has a **Retake** button next to Answers (not for archived or previous attempts). It asks first, then works like *Allow retake* on the full record.
- **Add teacher:** wider search (name or username) plus Grade, Section and Status (Active / Deactivated) filters, with an "X of N teachers" count.

## 19. Version 3.8: Excel question banks and Download format (2026-12-02)

- **Download format** (Quizzes → Add quizzes) gives a template as **JSON format** (`question-bank-format.json`) or **Excel format** (`question-bank-format.xlsx`, with a *Guide* sheet).
- **Choose question bank files** now accepts `.xlsx` / `.xls` as well as `.json`. Excel columns: Grade, Subject, Lesson ID, Lesson title, Question ID, Type, Question, Marks, Option A–D (more as Option E, F…), Correct answer (letter), Explanation, Accepted answers (short answer, separated by `|`). Rows with the same Lesson ID form one lesson. The Excel file is converted to the JSON structure and checked by the same rules, so errors read the same.
- Excel support (SheetJS 0.18.5 from cdnjs) loads only when an Excel file is chosen or the Excel format is downloaded. No Firestore or rules change.
- Tests: `e2e38.mjs` (13 checks: both downloads, both imports, Excel = JSON for every fixed bank, bad file, adding a quiz from Excel).

### Follow-up (also 3.8)

- **Quizzes table:** new **ID** column (sortable) next to the quiz title; the ID is no longer only a tooltip.
- **Import:** each new quiz's title can be edited in the list at the bottom of the import screen before pressing Add (separate quizzes; a merged quiz keeps its own title field). The quiz ID still comes from the lesson id.
- **About page:** journey extended with v3.6 (first real class), v3.7 (minimum time, filters, retakes) and v3.8 (Excel question banks, now). Numbers updated: 11 days, 14 releases, 20,000+ lines, 300+ checks, 50 modules.
- Tests: `e2e38b.mjs` (11).

## 20. Version 3.9: student interface and fullscreen exam security (2026-12-03)

Student pages only (`index.html`, `quiz.html`, `my-results.html`, `about.html` footer). Admin and teacher pages, Firestore data, rules and result calculation are unchanged. No extra Firestore reads or writes.

- **Student card** (start page): initials, name and Roll no. / Grade / Section chips, with two clear buttons that stay in the same place: **Edit my details** and **Switch student**. After Switch student, **Cancel** brings back the previous student.
- **All quizzes completed:** when every open quiz is submitted, a completion card appears with a large **Switch student** button and **Edit my details**. When no quiz is open for the class, the same card says so.
- **Exam isolation:** once the quiz begins, the site header is removed (it was sticky and see-through, with a link away from the quiz), the quiz bar (title, question number, progress) stays at the top on a solid background, and the page cannot scroll behind open dialogs.
- **Fullscreen required:** on devices that support fullscreen, **Begin / Continue** first switches to fullscreen; questions are not shown, and a timed quiz's timer is not started, until it is on. If the browser refuses, a message says fullscreen is required.
- **Fullscreen guard:** if fullscreen goes off during the quiz (Esc, the browser's exit control, a tab switch, or the browser dropping it), a full-window screen *Fullscreen mode required* covers the quiz at once. The quiz underneath is hidden (not only covered), inert and cannot scroll. **Return to fullscreen** brings back the same question with every answer. Each exit is counted once in *Fullscreen exits* (a 1-second local check catches browsers that drop fullscreen without an event).
- **Timer:** the time limit is enforced by the server (the security rules refuse answers after the deadline), so it cannot be paused; the guard shows the time left instead. Repeated exits therefore never add time, and the countdown stays correct after sleep, reloads or a background tab.
- Tab switches keep the existing rules (question hidden, recorded, warning on return). If the tab switch also dropped fullscreen, only the guard is shown.
- Phones without the Fullscreen API (iPhone Safari) cannot enter fullscreen at all; on those the quiz runs as before with the other protections, so those students are not blocked.
- **Footer:** EES logo, short description, links (My quizzes, About the platform), © year (updates itself) and *Developed by Ukesh Mainali* (links to About).
- Limits: no website can stop operating-system screenshots, screen recorders or a photo of the screen. The guard keeps the questions off screen whenever fullscreen is off.
- Tests: `dev-tests/v39/e2e39.mjs` (39 checks).

## 21. Version 4.0: examinations, access codes and separate exam results (2026-12-03)

Every quiz now has a **Type**: **Normal quiz** (default; every existing quiz stays normal and works exactly as before) or **Examination**. Nothing existing was deleted or rewritten. No Cloud Functions or server: everything is enforced by `firestore.rules`.

### What students see
- The start page has three areas: **Quizzes** (normal quizzes, unchanged), **Examinations** and **Exam results** (`exam-results.html`, also in the footer).
- **Examinations** lists only exams open for the student's grade and section, with subject, questions, marks, time limit, availability and status (*Available, Not started yet, Ended, In progress, Submitted*).
- **Enter** asks for the **examination access code**. When it is accepted, short instructions and **Start examination** appear; the exam then runs in the existing quiz screen (timer, fullscreen guard, saving and anti-cheat unchanged). One attempt per student, as before; **Allow retake** still works.
- **Exam results**: choose grade, section and the examination, type roll number, the **result access code** and the student's **personal code** (the 8-character code on their Check My Results slip). Shown: exam, name, class, roll, marks, percentage, pass mark and pass/fail, submission time. Never questions, answers or answer sheets.
- Messages: wrong code, results not published yet, result access closed, no result for these details.

### What staff do
1. **Edit** the quiz → **Type: Examination**. Grade and sections (all, or chosen ones) are the eligible students, as for any quiz. Open/Close per section works as before.
2. Quizzes → **⋯ → Exam settings…**:
   - **Examination access code**: *Generate*, *Custom…*, *Regenerate* (old code stops at once), *Copy*, **Code active** on/off (off = revoked), **Available from / until**.
   - **Result access code**: a different code (the dialog refuses the same one), **Result access** on/off, **Publish results** / **Update results** / **Withhold**.
3. Publishing grades any ungraded submission first, then writes one small result document per student. Press **Update results** after later submissions, regrading, or when the Admin renews personal codes. The report shows how many students have no personal code (they cannot see exam results until the Admin creates one on **Student results portal**).
- Permissions: exam access settings = whoever may **edit** the quiz (owner, Admin, or a share with Edit); result settings = whoever may **manage its results** (owner, Admin, or a share with Manage results). Examinations are left out of **Check My Results** completely.
- Multiple grades in one exam are not supported (a quiz has one grade everywhere: results, analysis, permissions). For "Grade 6 A, B and Grade 7 A", make one exam per grade.

### How it is secured (no secret is in the website or in a document students can read)
- Codes live in `examConfig/{quizId}`, readable only by staff who can see the quiz.
- An active exam code is represented by `examGates/{SHA-256("ees-exam|quizId|CODE")}`, which students can never read. To test a code a student must first record the try in `examTries/{quizId_grade_section_roll}` (8 quick tries, then one a minute per student), then ask for `examPasses/{uid_quizId}`. The rules grant the pass only if the try matches an active gate **of that exam**, the exam is open for that grade and section, inside its time window, and the grade + section + roll number is a **registered student** (with that student ID).
- The exam's questions (`quizContent`) and starting the attempt both require that pass. After a code is revoked or regenerated, nobody new gets in; students already writing can finish (their running attempt still opens the questions).
- Result codes: `resultGates/{SHA-256("ees-result|quizId|CODE")}` (single read only, never listed). Results: `examResults/{SHA-256(quizId, grade, section, roll, RESULT CODE, PERSONAL CODE)}`, readable only while `examResultList/{quizId}` says *published* and the version matches (a new result code hides all older documents). Listing is refused, so a classmate who knows the result code cannot open another student's result without that student's personal code.
- Limits: the exam start uses the existing student identification (grade, section, roll number of a registered student), so, as with normal quizzes, someone who knows a classmate's details and the class code could start the exam *as* that classmate (the real student then sees "started on another device"). Result pages are only as fresh as the last **Publish / Update**.

### Upgrade steps (nothing is deleted)
1. **Publish the new `firestore.rules`** in the Firebase console (Firestore → Rules) **before** uploading the files. New collections: `examConfig`, `examGates`, `examTries`, `examPasses`, `resultGates`, `examResultList`, `examResults`; changed: `quizzes` (type and window fields), `quizContent` and `attempts` (exam checks). No new index is needed.
2. Upload the website files to GitHub (Netlify publishes them). New files: `exam-results.html`, `js/examCore.js`, `js/examAdmin.js`, `js/examResults.js`.
3. If students should see exam results, make sure they have personal codes: **Student results portal → Access codes → Create codes**, and hand out the slips. The Check My Results portal itself may stay switched off.

### Testing done
- **68 security-rule tests** on the emulator (`dev-tests/v40/rules40.test.mjs`): all 12 scenarios plus forged counters, wrong-exam gates, closed and future exams, unregistered rolls, passes for another student, teacher permissions (owner, share without Edit, other teacher), result listing, withheld/published/version checks, and older quizzes without the new fields.
- **37 browser checks** on the emulators with the real pages (`dev-tests/v40/e2e40.mjs`): codes generated and customised in Exam settings, normal quiz unchanged, exam list per class, wrong code, another exam's code, console reads of questions and codes refused, an eligible student completing an exam, a second student with the same code, a Grade 7 student refused, results pending → published, exam code refused as a result code, own result shown, classmate's result refused, regenerated result code, revoked exam code, withhold, result access off, phone layout without sideways scrolling. Also fixed: the student page could stay on "Looking for your record…" when a grade with one section was chosen after typing the roll number.

