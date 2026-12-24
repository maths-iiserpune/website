-- ============================================================================
-- seed/seed.sql — Cleaned legacy data seed for Maths Club IISER Pune
-- ============================================================================
-- Source: extracted legacy Google Site mirror (gsite/pages/*.md + assets-and-embeds.json).
-- Target schema: migrations/0001_init.sql.
--
-- Idempotency
--   * PRAGMA foreign_keys = OFF is set BEFORE BEGIN (SQLite ignores PRAGMA
--     foreign_keys changes inside a transaction). Even so, DELETE runs in
--     child -> parent order and INSERT runs parent -> child with explicit
--     integer IDs, so the script is also valid with foreign keys enabled.
--   * Re-running yields byte-identical table contents (explicit IDs and fixed
--     updated_at values; sqlite_sequence never matters because IDs are
--     explicit).
--   * announcements / admin_sessions / login_attempts are intentionally NOT
--     touched (no announcements seeded so admin CRUD tests start clean).
--
-- Asset policy: poster_* / photo_* are NULL (never hotlink
-- sites.google.com/sitesv-images-rt URLs); slides are external Drive links
-- only where a real link existed in the source.
--
-- Cleaning notes (see SPEC.md Slice 6):
--   * Spacing typos fixed: 2024-25, Pólya, 07:00 PM, LHC 101/107/108, etc.
--   * Leaked editor notes on Integration Bee pages were stripped.
--   * Stale 2025 Pi-Week registration forms were stripped (registration_url
--     for pi-week-2025 is NULL).
--   * Hardcoded Google Meet link https://meet.google.com/dyt-htut-jrh was
--     stripped (venue kept as 'Online (Google Meet)').
--   * "Stay Tuned to this website for updates!" removed from May 12 summary.
--   * "Dr. Amartya Sen" corrected to "Dr. Amartya Kumar Dutta" everywhere.
--   * Date conflicts resolved: vector-fields talk uses 2023-01-19 (detail
--     page; index said 18 Jan 2023); math-with-pictures uses 2022-11-15
--     (index; detail page said 2023).
--   * Pólya Collective page actually lists 12 talks (SPEC said 11); all 12
--     are seeded, in page order.
--   * Unicode math-bold letters in 2024-25 roster names normalized to ASCII.
-- ============================================================================

PRAGMA foreign_keys = OFF;

BEGIN;

-- ----------------------------------------------------------------------------
-- Wipe seeded tables (child -> parent order)
-- ----------------------------------------------------------------------------
DELETE FROM event_sessions;
DELETE FROM talks;
DELETE FROM events;
DELETE FROM talk_series;
DELETE FROM event_series;
DELETE FROM publications;
DELETE FROM team_members;
DELETE FROM site_settings;
DELETE FROM search_index;

-- ----------------------------------------------------------------------------
-- event_series (4 rows)
-- ----------------------------------------------------------------------------
INSERT INTO event_series (id, slug, name, cadence, blurb, sort_order) VALUES
(1, 'pi-week', 'Pi-Week / π-Day', 'Annual (week of 14 March)', 'Week-long celebration of π with talks, treasure hunt, stalls and competitions, culminating on π Day (14 March).', 1),
(2, 'may-12-initiative', 'May 12 Initiative', 'Annual (12 May)', 'Celebrating women in mathematics for Maryam Mirzakhani''s birthday on 12 May, with talks, screenings and discussions.', 2),
(3, 'integration-bee', 'Integration Bee', 'Annual', 'A friendly competition for IISER Pune students on evaluating integrals.', 3),
(4, 'sudoku', 'Sudoku Contest', 'One-off (Dec 2022)', 'Week-long sudoku contest hosted by the Maths Club in the last week of December 2022.', 4);

-- ----------------------------------------------------------------------------
-- talk_series (6 rows)
-- ----------------------------------------------------------------------------
INSERT INTO talk_series (id, slug, name, blurb, sort_order) VALUES
(1, 'student-talks', 'Student Talks', 'Student talks are given by 4th and 5th-year students who are passionate about mathematics, presenting a topic of their interest to fellow math enthusiasts.', 1),
(2, 'lets-talk-math', 'Let''s Talk Math', 'A discussion series presenting topics through conversation rather than formal talks. The speaker introduces the topic, then poses questions for the audience to think through together.', 2),
(3, 'ms-talk-series', 'MS Talk Series', 'Fifth-year Mathematics BS-MS students present their MS thesis work, giving the audience an appreciation of the research done during the thesis.', 3),
(4, 'pi-day-talks', 'π-Day Talks', 'On the occasion of π Day, the Maths Club organises talks by professors from IISER Pune and other universities on a variety of topics.', 4),
(5, 'professor-talks', 'Professor Talks', 'Professors give talks on diverse topics, giving exposure to different fields and current research.', 5),
(6, 'polya-collective-talks', 'Pólya Collective Talks', 'Pólya Collective — a subsidiary of the Maths Club — is a platform to discuss cool, usually non-curricular mathematics among peers: papers, expositions, semester projects and problems. Meetings ideally happen once a week.', 6);

-- ----------------------------------------------------------------------------
-- events (9 rows; id 2 is the deliberately DRAFT π-Day 2025 shell)
-- ----------------------------------------------------------------------------
INSERT INTO events (id, slug, series_id, title, edition_year, starts_at, ends_at, venue, summary_md, registration_url, poster_provider, poster_ref, featured, is_draft, updated_at) VALUES
(1, 'pi-week-2025', 1, 'Pi-Week 2025', 2025, '2025-03-08T00:00:00+05:30', '2025-03-14T23:59:59+05:30', 'IISER Pune',
'Pi ≈ 3.14 ≅ 3/14 that is, March 14 — Pi Day.

Pi Week is an exciting annual celebration hosted by the Math Club of IISER Pune, dedicated to the fascinating world of mathematics and the constant that defines circles — π (Pi). This week-long event takes place every year during the week just before 14 March, Pi Day.

Throughout Pi Week, the Math Club organises a variety of fun and educational activities including a treasure hunt, interactive stalls, and various competitions, all designed to spark curiosity and engage students in the beauty and mystery of mathematics.

### Treasure Hunt — 8 March 2025
Gather your friends, form a team of three, and prepare for a night of strategy, logic, and discovery. If you don''t have a team, you can still take part and we''ll match you with others.

- When: 22:00 onwards, Saturday 8 March 2025
- Where: starting from the amphitheatre, spreading across the entire campus
- Prerequisites: None — just bring your curiosity and maybe a calculator for emotional support
- Prize pool: ₹7500

### Life of Pi (π-Day skit) — 13 March 2025
- Where: Pt. Madan Mohan Malviya Hall, Guest House, IISER Pune
- Video: https://www.youtube.com/watch?v=HBem09oVnho

"Curious and playful, Pi embarks on a journey of self-discovery through the ages, as her identity is shaped by interactions with great mathematicians and historical figures." A skit written by Prof. Steven Spallone (IISER Pune), performed for the second time on campus as part of Pi-Week 2025.',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30'),

-- Draft shell: dedupes the four 2025 π-Day talks that live in `talks` with
-- event_id = 2. MUST stay is_draft = 1 and MUST NOT appear in search_index.
(2, 'pi-day-2025', 1, 'π-Day 2025', 2025, '2025-03-08T00:00:00+05:30', '2025-03-14T23:59:59+05:30', 'IISER Pune',
'Draft: the 2025 π-Day talks are published under /talks; add verified sessions and the run of show before publishing this event.',
NULL, NULL, NULL, 0, 1, '2025-03-14T23:59:59+05:30'),

-- TODO: π Day 2024 schedule grid ("Day 1 / Day 2 and 3 / Day 4 and 5") was
-- client-rendered and is not recoverable from the legacy mirror; extend the
-- summary / sessions when an editor supplies the schedule.
(3, 'pi-day-2024', 1, 'π Day 2024', 2024, '2024-03-09T00:00:00+05:30', '2024-03-14T23:59:59+05:30', 'IISER Pune',
'Math Day — Pi Day Celebrations from the 9th to 14th of March 2024: interesting talks, fun-filled juggling performances, heated panel discussions, exciting games, engaging stalls, and many more!',
NULL, NULL, NULL, 1, 0, '2025-03-14T23:59:59+05:30'),

(4, 'pi-day-2023', 1, 'π Day 2023', 2023, '2023-03-11T00:00:00+05:30', '2023-03-14T23:59:59+05:30', 'IISER Pune',
'Pi Day 2023 — 5th annual π Day celebration at IISER Pune, 11–14 March 2023. Sessions: 5 talks, a panel discussion, outreach to school students, and a treasure hunt.',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30'),

(5, 'pi-day-2022', 1, 'π Day 2022', 2022, NULL, NULL, NULL,
'π Day 2022. Legacy page carried no extractable body text — archival entry.',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30'),

(6, 'may-12-initiative-2023', 2, 'May 12 Initiative — 2023 Edition', 2023, '2023-05-12T00:00:00+05:30', '2023-05-13T23:59:59+05:30', 'IISER Pune',
'## Celebrating Women in Mathematics at IISER Pune — May 12 Initiative, 2023 Edition

### What''s the story behind the May 12 initiative?
On 31st July 2018 in Rio de Janeiro, the Women''s Committee of the Iranian Mathematical Society presented to the participants of the World Meeting for Women in Mathematics, (WM)², a proposal that Maryam Mirzakhani''s birthday — May 12th — be recognised and supported to celebrate women in mathematics. This was approved by a vast majority of (WM)² participants and the decision was made to disseminate the initiative.

Every year thereafter, many events have been organised worldwide and collated on the [May12 initiative website](https://may12.womeninmaths.org).

### Who is Maryam Mirzakhani?
Maryam Mirzakhani was an Iranian mathematician and a Professor of Mathematics at Stanford University. She was one of the world''s leading experts in geometry and dynamical systems. She died tragically from cancer in 2017 at the early age of 40. In 2014 she was awarded the Fields Medal for her outstanding contributions to the dynamics and geometry of Riemann surfaces and their moduli spaces, becoming the first woman — and the first Iranian — to receive the prize. 12 May, her birthday, was chosen to celebrate Women in Mathematics in her memory.

### Organisers
- Dr. Anisa Chorwadwala
- Dr. Mousomi Bhakta
- Dr. Rabeya Basu
- Maths Club',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30'),

-- Leaked editor notes from the legacy Integration Bee pages were removed.
(7, 'integration-bee-2023', 3, 'Integration Bee 2023', 2023, NULL, NULL, NULL,
'Integration Bee 2023 at IISER Pune.',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30'),

(8, 'integration-bee-2022', 3, 'Integration Bee 2022', 2022, NULL, NULL, NULL,
'Integration Bee 2022 at IISER Pune.',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30'),

(9, 'sudoku-contest-2022', 4, 'Sudoku Contest 2022', 2022, '2022-12-25T00:00:00+05:30', '2022-12-31T23:59:59+05:30', NULL,
'With the winter vacation halfway through, the Math Club organised an exciting sudoku contest in the last week of December. The competition commenced on 25th December 2022 and ended on 31st December 2022.',
NULL, NULL, NULL, 0, 0, '2025-03-14T23:59:59+05:30');

-- ----------------------------------------------------------------------------
-- event_sessions
--   ids 1-2   -> event 1 (pi-week-2025)
--   ids 3-9   -> event 4 (pi-day-2023; legacy π-Day 2023 subpages / pi-day-talks list duplicated two sessions; duplicates removed)
--   ids 12-13 -> event 6 (may-12-initiative-2023)
-- Sessions intentionally mirror the matching `talks` rows (lib/db.js
-- getEventBySlug reads only event_sessions for session details).
-- ----------------------------------------------------------------------------
INSERT INTO event_sessions (id, event_id, kind, title, speaker_name, starts_at, venue, abstract_md, youtube_id, slides_provider, slides_ref, sort_order) VALUES
-- pi-week-2025 (event 1)
(1, 1, 'contest', 'Treasure Hunt', NULL, '2025-03-08T22:00:00+05:30', 'Amphitheatre, IISER Pune', 'Team-of-three night treasure hunt across campus. Prize pool ₹7500.', NULL, NULL, NULL, 1),
(2, 1, 'screening', 'Life of Pi (π-Day skit)', 'Prof. Steven Spallone', '2025-03-13T00:00:00+05:30', 'Pt. Madan Mohan Malviya Hall, Guest House, IISER Pune', '"Curious and playful, Pi embarks on a journey of self-discovery through the ages, as her identity is shaped by interactions with great mathematicians and historical figures." A skit written by Prof. Steven Spallone (IISER Pune), performed for the second time on campus as part of Pi-Week 2025.', 'HBem09oVnho', NULL, NULL, 2),

-- pi-day-2023 (event 4)
(3, 4, 'talk', 'Jugglology', 'Prof. Steven Spallone', '2023-03-11T14:00:00+05:30', 'CV Raman Auditorium', 'On the occasion of Pi Day celebrations, Prof. Steven Spallone, from IISER Pune''s Mathematics department, will deliver a Jugglology lecture involving a live juggling demonstration.', NULL, NULL, NULL, 1),
(4, 4, 'talk', 'Why should we learn logic?', 'Dr. R. Ramanujam', '2023-03-11T17:00:00+05:30', 'CV Raman Auditorium', 'Prof. Ramanujam is a retired professor of Mathematics at IMSC (Institute of Mathematical Sciences), Chennai. His research interests are mathematical logic, automata theory, security theory and game theory, and he was awarded the Indira Gandhi prize for popularizing science in 2020. Reasoning is fundamental to all disciplines, especially mathematics, yet logic is not a formal part of most curricula. Learning some mathematical logic may be helpful for almost all of us, illustrated with puzzles and examples; we also point to the deep connection between logic and computation.', NULL, NULL, NULL, 2),
-- Stub page in the legacy mirror (empty body) — leave abstract empty, do not invent.
(5, 4, 'talk', 'Talk by Dr. Ravi Kulkarni', 'Dr. Ravi Kulkarni', NULL, NULL, '', NULL, NULL, NULL, 3),
(6, 4, 'panel', 'Bridging the Gap — Panel Discussion', NULL, NULL, NULL, 'In the Panel Discussion "Bridging the Gap", hosted by the Math Club in collaboration with the Literary Club, our esteemed panelists will delve into the fascinating world of mathematical pedagogy and ways to improve and encourage mathematical curiosity among students. With students frequently switching their majors from math to other subjects, the panel will discuss whether the structure of the educational system or the increasing appreciation of the application of mathematics in other fields is the reason behind this trend, and discuss the cultural differences between disciplines from an outsider''s view of mathematics.', NULL, NULL, NULL, 4),
-- Stub page in the legacy mirror (empty body) — leave abstract empty, do not invent.
(7, 4, 'outreach', 'Outreach to School Students', NULL, NULL, NULL, '', NULL, NULL, NULL, 5),
(8, 4, 'contest', 'π Day Treasure Hunt', NULL, NULL, NULL, 'The ''Treasure Hunt'' consists of an enthralling story and exciting clues to guide you to your destination and promises to be a thrilling experience.', NULL, NULL, NULL, 6),
(9, 4, 'talk', 'Philosophy of Mathematics', 'Prof. Ravindra Kulkarni', '2023-03-14T19:00:00+05:30', 'CV Raman Auditorium', 'The talk will be an interactive session, leading to philosophical issues about the definition of mathematics and finally arriving at a definition of mathematics.

About the speaker: Prof. Ravindra Kulkarni is a distinguished differential geometer. He was the Guggenheim fellow for the academic year 1980-1981. After his stint as director of Harish Chandra Research Institute, he was also the head of the Mathematics department at IIT Bombay.', 'fpn-1ZklKDI', NULL, NULL, 7),

-- may-12-initiative-2023 (event 6)
(12, 6, 'talk', 'Life and Works of Dr. Cristiana De Filippis', 'Dr. Cristiana De Filippis', '2023-05-12T14:30:00+05:30', 'Online (Zoom, livestreamed on YouTube)', 'An online talk on the life and work of Dr. Cristiana De Filippis. The first 45 minutes cover her research under the title "Quasiconvexity Meets Non-Linear Potential Theory"; the last fifteen minutes are devoted to her mathematical journey.

Abstract: A classical problem in the regularity theory for vector-valued minimizers of multiple integrals consists in proving their smoothness outside a negligible set, cf. Evans (ARMA ''86), Duzaar & Mingione (Ann. IHP-AN ''04), Schmidt (ARMA ''09). In this talk I show how to infer sharp partial regularity results for relaxed minimizers of degenerate/singular, nonuniformly elliptic quasiconvex functionals, using tools from nonlinear potential theory. In the setting of functionals with (p,q)-growth (Marcellini, Ann. IHP-AN ''86; ARMA ''89) I derive optimal local regularity criteria under minimal assumptions on the data. This talk is partly based on joint work with Bianca Stroffolini (University of Naples Federico II).

About the speaker: Dr. Cristiana De Filippis is an assistant professor at the University of Parma, Italy, specialising in the calculus of variations and regularity theory of differential equations. She completed her PhD at the University of Oxford in 2019 and was awarded the G-Research Prize that year. In 2020 she was listed among the top cited mathematicians by the AMS. In 2021 she received the Gioacchino Iapichino prize of the Accademia Nazionale dei Lincei. This year she has been elected as one of the 30 fellows of the European Mathematical Society Young Academy.', 'MOP1n53-Ur0', NULL, NULL, 1),
(13, 6, 'screening', 'Movie Screening — Olga Ladyzhenskaya', NULL, '2023-05-13T19:00:00+05:30', 'LHC 107, IISER Pune', 'Screening of the short film ''Olga Ladyzhenskaya'', produced and directed by Ekaterina Eremenko, premiered at (WM)² 2022 at the OAL Celebration. Audio: Russian and English; subtitles: English; duration 30 minutes. Trailer (not the screening itself): https://www.youtube.com/watch?v=rcvTpbpl8GA', 'rcvTpbpl8GA', NULL, NULL, 2);

-- ----------------------------------------------------------------------------
-- talks (37 rows)
--   ids 1-3   student-talks (3)
--   ids 4-5   lets-talk-math (2)
--   ids 6-15  ms-talk-series (10)
--   ids 16-18 professor-talks (3)
--   ids 19-25 pi-day-talks (7)
--   ids 26-37 polya-collective-talks (12; source page has 12, not 11)
-- ----------------------------------------------------------------------------
INSERT INTO talks (id, slug, series_id, event_id, title, speaker_name, speaker_affiliation, delivered_on, venue, abstract_md, youtube_id, slides_provider, slides_ref, is_draft, updated_at) VALUES
-- Student Talks (series 1)
(1, 'basel-problem-and-summing-rational-functions', 1, NULL, 'The Basel Problem and Summing Rational Functions over Integers', 'Pranjal Jain', NULL, '2023-09-04T18:55:00+05:30', 'LHC 103', 'Every Calculus student has at some point, come across the Basel Problem. In closed form this problem was first solved by Euler. Using an ingenious heuristic to factorise the Maclaurin Series of sin(x) as if it were a polynomial.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(2, 'shape-of-soap-films', 1, NULL, 'Shape of Soap Films: Story of Solving an Open Problem', 'Sreedev M', NULL, '2023-02-07T19:00:00+05:30', 'LHC 103', 'Soap films are examples of locally area-minimizing surfaces, which have vanishing mean curvature. Given a closed wire frame, one can ask how many soap films are spanning it, and what''s the shape of such a soap film. This problem can be approached and solved using tools of complex analysis. In this talk, we will present the story of answering this question in a slightly different environment. Along with the solutions and the experiences, we would also go through some beautiful ideas that didn''t work, and also some potential ideas which we have no clue whether or not will work. This work was done with the help of lots of amazing conversations and exchanges with my wonderful advisor Rukmini Dey (ICTS Bangalore) and my lovely friend Arka Das (IISC Bangalore).', 'ZMNHc7r4qSU', NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
-- Date conflict in legacy source: index said 18 January 2023, detail page
-- said 19 January 2023; 2023-01-19 (detail page) is used here.
-- TODO: ambiguous shared Drive file 1Uc3dnEtT77CZf-y_Wy6DeLQIuKgyFj33 — the
-- same slides link appears on BOTH this talk and `math-with-pictures`; at
-- least one attribution is wrong. It is linked here only, and
-- `math-with-pictures.slides_*` is left NULL. Confirm ownership before
-- re-enabling it on either talk.
(3, 'vector-fields-bundles-and-the-hairy-ball-theorem', 1, NULL, 'Vector Fields, Bundles and the Hairy Ball Theorem', 'Karthik Suraj Vasisht', NULL, '2023-01-19T19:00:00+05:30', 'LHC 101', 'Did you know that at any given point of time, there is a location on Earth where the wind speed is zero? The reason lies in the theory of vector fields. Vector fields are easily observable in nature and are widely used in sciences like physics or climate science. In mathematics, vector fields are part of the deep and powerful theory of vector bundles. In this talk, I''ll start off with a basic introduction to vector bundles and we''ll look at some simple examples. We''ll try to understand why vector bundles are so useful and their relation to other areas of mathematics. In the end we''ll discuss the "Hairy Ball Theorem" and some consequences of it. I will develop most of the concepts required during the talk but some familiarity with basic topology will definitely be useful.', NULL, 'external', 'https://drive.google.com/file/d/1Uc3dnEtT77CZf-y_Wy6DeLQIuKgyFj33/view?usp=drive_link', 0, '2025-03-14T23:59:59+05:30'),

-- Let's Talk Math (series 2)
(4, 'bijective-proofs', 2, NULL, 'Bijective Proofs', 'Varun Shah', NULL, '2023-03-31T19:00:00+05:30', 'LHC 108', 'Combinatorics has come to mean a lot of things, most of which can be summarized as the study of finite structures. In this talk, we will look at problems that involve counting objects, or enumerative combinatorics. One can approach these in a plethora of ways, but one that is especially fun and important is to come up with bijective proofs where you transfer one counting problem that seems "difficult" to another "easier" one by putting the two sets into exact correspondence.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
-- Date conflict in legacy source: index said 15 November 2022, detail page
-- said 15 November 2023; 2022-11-15 (index) is used here.
-- TODO: see the shared Drive slides file note at talk id 3
-- (1Uc3dnEtT77CZf-y_Wy6DeLQIuKgyFj33); slides deliberately left NULL here.
(5, 'math-with-pictures', 2, NULL, 'Math with Pictures', 'Sreedev M', NULL, '2022-11-15T18:30:00+05:30', 'LHC 108', '"In these days the angel of topology and the devil of abstract algebra fight for the soul of every individual discipline of mathematics" — Herman Weyl

Inspired by the above quote, the first session of Let''s Talk Math will be on "Math with Pictures". We start by talking about how geometry appears in mathematics and how it is interconnected to other branches such as algebra, number theory, and analysis. This will give a bird''s eye view into the world of math with wonderful pictures. Then the floor is open to everyone and we will be laying out a secret plan to replace all the dry algebraic equations in mathematics with beautiful artworks.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),

-- MS Talk Series (series 3) — all venue LHC 101
(6, 'loop-groups-and-simplicial-homotopy-theory', 3, NULL, 'Loop Groups and Simplicial Homotopy Theory', 'Karthik Vasisht', NULL, '2023-04-03T19:00:00+05:30', 'LHC 101', 'In this talk, we introduce simplicial homotopy theory and its relation to "classical" algebraic topology. The talk will begin with the basic notions of homotopy and homotopy groups from algebraic topology. We then introduce the notion of simplicial sets and the simplicial versions of homotopy and homotopy groups. Finally, we''ll look at a situation where working with simplicial sets is more advantageous as compared to working with topological spaces. The talk will involve many examples to make it easier to understand the concepts that are being developed. I will also talk about my experiences in conducting research for the past year.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(7, 'lonely-runner-conjecture', 3, NULL, 'The ''Lonely Runner Conjecture''', 'Hrishikesh V', NULL, '2023-04-04T19:00:00+05:30', 'LHC 101', 'Imagine that you are running on a circular track. For company, you have a few friends with you. No two of you run at the same speed and all of you have a constant, non-zero speed. If you all run in the same direction, will there ever be a moment when you are a set minimum distance apart from the friend nearest to you? Does the same thing happen with each of your friends? In this talk, we shall look at different formulations of the conjecture, and the various approaches that have been taken to tackle the problem. I''ll then explain, in brief, how the conjecture can be viewed geometrically using the concept of polyhedra. Finally, we see some of the important known results, especially those proven using the polyhedral theory approach.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(8, 'how-large-can-homogeneous-sets-in-graphs-be', 3, NULL, 'How large can homogeneous sets in Graphs be?', 'Mihir Neve', NULL, '2023-04-05T19:00:00+05:30', 'LHC 101', 'Consider the party problem — Given 6 people at a party, you can always find 3 people who are all either mutually friends or mutually strangers. Such symmetric relations are best captured in math by the notion of ''Graphs'' — a set of nodes, where two nodes are joined by an edge if they are related in some way. No, these aren''t the same graphs which we usually see in our calculus courses, but are interesting nevertheless. In a graph, if a subset of nodes are all pairwise connected or pairwise disconnected, like the 3 people above, then it is said to be a homogeneous set. We ask the question: "Given a graph, how large homogeneous sets can it have?" In this talk, we shall look at some basics of graphs, and take a dive into the world of Ramsey Theory and Structural Graph Theory while trying to answer this question. We shall look at the Erdös-Hajnal conjecture, and as we shall see, help comes from a surprising place.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(9, 'characterization-of-uniform-pro-p-groups', 3, NULL, 'Characterization of Uniform Pro-p Groups', 'A P Aravintakshan', NULL, '2023-04-10T19:00:00+05:30', 'LHC 101', 'Profinite Groups are a fascinating family of topological groups which can also be defined using the notion of an inverse limit. We start by discussing this equivalence, and using this theory we try to understand various different kinds of profinite groups such as Pro-p Groups, Powerful Pro-p Groups, and Uniform Pro-p Groups. Uniform Pro-p Groups have a well-defined structure to them, being torsion free and homeomorphic to Z_p^d, where d is the number of topological generators of the group, and have far-reaching applications in Number Theory. We then elaborate on the characteristics of various different families of Uniform Pro-p Groups.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(10, 'a-tour-of-graph-transformation-problems', 3, NULL, 'A tour of graph transformation problems', 'Anirudh Rachuri', NULL, '2023-04-11T19:00:00+05:30', 'LHC 101', 'Consider two clusters of computers, that have constant communication with each other. Due to an increase in malware in one of the clusters, you want to cut off communication between the two. However, these computers are performing vital tasks, and you can only switch off a limited number of them. How do you decide which computers to switch off? The field of graph theory is filled with a plethora of such algorithmic problems. Many of these are deemed "too hard to solve", however, there exist numerous ways to get around this issue. One of the more popular ways is to only allow inputs satisfying a certain property. By restricting our inputs, we can exploit their properties, and perhaps come up with efficient solutions for the problem at hand. In this talk, I will focus on one of the most prevalent and well-studied graph classes, namely the class of chordal graphs. We will explore some of its beautiful properties, and understand how one can use them to build efficient algorithms.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(11, 'simplicial-complexes-on-seifert-surfaces-of-knots', 3, NULL, 'Simplicial Complexes on Seifert Surfaces of Knots — A Tale of Two Structures', 'Ipsa Bezbarua', NULL, '2023-04-12T19:00:00+05:30', 'LHC 101', 'Over the last century, knot theory has developed into an active area of research in topology. This is partly due to its connections with several other areas of science and technology. In the domain of mathematics, low-dimensional topologists look to results and techniques from knot theory to gain a better understanding of 3-manifolds. One of the fundamental structures studied in knot theory is a compact connected surface whose boundary is the knot under consideration, called a Seifert surface. In this talk, we will learn various properties related to two well-known simplicial complexes constructed using the Seifert surfaces of knots — the incompressible complex and the Kakimizu complex (named after Osamu Kakimizu). We will look at some classic properties of the Kakimizu complex, the more popular of the two, like contractibility and local infiniteness. I will then talk about my experiences of trying to extend some of these properties to the seemingly less cool incompressible complex, who (SPOILER ALERT) may be a lot more interesting than we originally thought. I will also recount my experiences of reasoning with (aka, researching) these complexes.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(12, 'exact-exponential-algorithms', 3, NULL, 'Exact Exponential Algorithms', 'Ajaykrishnan ES', NULL, '2023-04-13T19:00:00+05:30', 'LHC 101', 'Imagine yourself to be a tiny fish frantically looking for directions to "P. Sherman, 42 Wallaby Way, Sydney". Since time is of the essence, you and your friend collect various pieces of information which might help find the way. Unfortunately, many of them end up contradicting each other and you are left with no choice but to ignore a few. In the talk we shall see how hopeless our situation can be, but considering how crucial our task is, we will do the best we can to solve the problem. Along the way, we shall learn what P and NP are and why a lot of people believe them to not be equal. We will observe that this conjecture (if true) leaves us with a lot of problems that cannot be solved efficiently and explore a way to cope with this intractability. In the end, we could also briefly look at another problem called Knot-Free Vertex Deletion which is central to my Masters thesis and go over some ideas which were helpful in designing a faster algorithm for the same.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(13, 'computational-complexity-of-pilot-assignment-in-cell-free-massive-mimo', 3, NULL, 'Computational Complexity of the Pilot Assignment problem in Cell-Free Massive MIMO', 'Shruthi Prusty', NULL, '2023-04-14T19:00:00+05:30', 'LHC 101', 'Wireless networks is an essential technology for enabling flexible communication and connectivity between individuals (or machines) across regions. In addition, it is transforming every sector of the economy (transportation, healthcare, education, etc.), and powerful new technologies (artificial intelligence, internet of things, etc.) are being built upon it. Cellular networks is the technology that 1G to 5G relies on. However, as the number of devices that depend on wireless communication networks continues to grow, each needing a high connection rate and better coverage with minimal interference, this technology will no longer be suitable. For future wireless communications (e.g., 6G), the key technology that has the potential to enhance connectivity and provide better coverage for billions of users is referred to as Cell-Free Massive Multiple-Input Multiple-Output (CF-mMIMO). CF-mMIMO is accompanied by many challenges, one of which is how to efficiently manage limited resources, giving rise to the resource allocation problem in wireless networks. This talk will describe a major problem that hinders resource allocation in wireless networks, namely the Pilot Assignment problem (PA). To design heuristics that can find reasonably good solutions to PA, the problem has been mapped to several well-known graph theory problems which fall in the class of NP-hard problems. However, there is no literature that formally states the PA problem as a mathematical problem, let alone explicitly prove complexity results for it. The aim of this talk is to look at the pilot assignment problem from a theoretical computer science perspective and present a few results on the complexity and approximability of this problem. We discuss our findings in the context of the algorithms already proposed in the literature to tackle this problem.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(14, 'formalising-mathematics-and-algorithms-using-computers', 3, NULL, 'Formalising mathematics and algorithms using computers', 'Anand Tadipatri', NULL, '2023-04-15T19:00:00+05:30', 'LHC 101', 'Proof assistants are softwares capable of verifying mathematical arguments down to their foundational details. Those built on the mathematical foundation of type theory can also be used as programming languages, due to a deep correspondence between programs and proofs. The first half of this talk will introduce proof assistants and their various capabilities, with a particular focus on the Lean4 proof assistant. In the second half, I will speak about a recent formalisation work done jointly with my MS advisor Dr. Siddhartha Gadgil, which illustrates how a proof assistant may be used to formalise results that involve both proofs and computations. The talk will conclude with a demonstration of a tool for automatically formalising mathematical statements to Lean code.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(15, 'the-geometry-of-curves-and-the-shapes-of-minimal-surfaces-joining-them', 3, NULL, 'The geometry of curves and the shapes of minimal surfaces joining them', 'Sreedev M', NULL, '2023-04-16T19:00:00+05:30', 'LHC 101', 'Minimal surfaces are zero mean curvature surfaces that appear in nature as idealized soap films. Given two curves one can ask for a minimal surface connecting them. In this talk, we would look at the shapes of such curves and how it controls the image of the minimal surfaces interpolating them. Besides containing lots of creative arguments involving beautiful pictures, this talk would also explore various other different branches such as Fourier analysis, complex analysis, split-complex analysis, functional analysis, and so on. This is a joint work with Prof. Rukmini Dey (ICTS Bangalore).', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),

-- Professor Talks (series 5)
-- Hardcoded Google Meet link stripped; venue is plain text only.
(16, 'automated-theorem-proving-and-its-role-in-mathematics', 5, NULL, 'Automated Theorem Proving and Its Role in Mathematics', 'Prof. Siddhartha Gadgil', 'Professor, Department of Mathematics, IISc Bangalore', '2024-12-22T10:00:00+05:30', 'Online (Google Meet)', 'Since the launch of ChatGPT about two years ago, GPT-like "foundation models" in AI have become a common tool. Such models continue to rapidly improve, including in their reasoning capabilities. Meanwhile, over the last few years Interactive Theorem Provers, especially Lean and its library Mathlib, are entering the mainstream of mathematics. Alongside these more dramatic advances, mathematical software such as Computer Algebra Systems as well as Symbolic AI based Automated Theorem Provers have continued to advance rapidly.

The capabilities of Generative AI, Interactive Theorem Provers, Symbolic AI and Mathematical software complement each other, showing great promise for tools to help in mathematical discovery. In the longer run these show potential for fully autonomous mathematical discovery.

In this talk I will discuss examples of what has been done with such systems, including hybrid ones, and the potential for their use. I will also discuss the possibility of autonomous systems and their ramifications.

About the speaker: Dr. Siddhartha Gadgil is a Professor in the Department of Mathematics at the Indian Institute of Science. His research interests are in (low-dimensional) topology and related areas, including geometric group theory, Riemannian geometry and metric geometry (and its relation to probability theory). More recently, he is focused on automated theorem proving, i.e., trying to get computers to do mathematics.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(17, 'various-avatars-of-winding-numbers', 5, NULL, 'Various Avatars of Winding Numbers', 'Prof. Vinayak M. Sholapurkar', 'Adjunct Professor, B.P. Pune', '2023-08-21T19:00:00+05:30', 'LHC 103', 'The concept of winding number appears in a variety of branches of mathematics like Complex Analysis, Topology, Functional Analysis, etc. In this lecture, we propose to take a survey of the situations it appears and explain the underlying importance of the notion.

About the speaker: Prof. Vinayak Sholapurkar was the Head of the Center for Postgraduate Studies in Mathematics, SP College, Pune. He was the National Coordinator of the Mathematical Olympiad in India from 2013–16, is the Chief Coordinator of the Madhava Mathematics Competition and a Governing Body member of Bhaskaracharya Pratishthana, Pune.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(18, 'triangulated-categories', 5, NULL, 'Triangulated Categories', 'Dr. Vivek Mohan Mallick', 'IISER Pune', '2023-02-04T11:00:00+05:30', 'LHC 108', 'We shall define triangulated categories and sketch proof that both the homotopy category of complexes and the derived category of an abelian category are triangulated. We shall study some properties of triangulated categories and, if time permits, study a few more examples.

In collaboration with the Grothendieck School of Thoughts (https://gstmath.in/).', 'yp40HIVWWY8', NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),

-- π-Day Talks (series 4)
-- ids 19-22 are the 2025 π-Day talks; they link to the draft event id 2
-- (pi-day-2025). The talks themselves are published (is_draft = 0).
(19, 'area-and-perimeter-story-of-queen-dido', 4, 2, 'Area and Perimeter of Some Shapes and the Story of Queen Dido', 'Dr. Anisa Chorwadwala', 'Associate Professor, IISER Pune', '2025-03-08T09:30:00+05:30', 'NLH, IISER Pune', 'We will discuss the area and perimeter of some well-known geometric figures like triangles, rectangles, polygons, circles, etc. One can ask questions like: "If we have a collection of rectangles all having the same perimeter p = 20 cm (say), what can we say about the area of these rectangles? Can any such rectangle have area 100 cm²? If yes, then why? If no, then why not? Can we find a rectangle with perimeter 20 cm having the largest possible area, or the smallest possible area? Can we prove or disprove our guesswork mathematically?" We will ask similar questions for other shapes like triangles and circles as well. Since March 8th is International Women''s Day, I will also mention the story of Queen Dido, which is closely connected to such geometric questions.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(20, 'primes-and-their-distribution', 4, 2, 'Primes and their Distribution: Order, Randomness and Bias', 'Dr. Chandrasheel Bhagwat', 'Associate Professor, IISER Pune', '2025-03-08T14:30:00+05:30', 'LHC 103, IISER Pune', 'Prime numbers and their distribution in integers, congruence classes and conjugacy classes of absolute Galois groups. A glimpse of the famous results of Dirichlet and Chebotaryov about prime density, and also the celebrated prime number theorem and its connection with the Riemann hypothesis. Chebyshev''s bias and its meaning in statistical terms like Markov chains and conditional distributions. The talk will be mostly accessible and of interest to first-year UG students onwards.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(21, 'mathematical-theory-of-knots-in-understanding-proteins', 4, 2, 'Mathematical Theory of Knots in Understanding Proteins', 'Dr. Rama Mishra', 'Professor, IISER Pune', '2025-03-08T15:30:00+05:30', 'LHC 103, IISER Pune', 'Knot theory is a branch of topology in mathematics where research requires top-notch sophisticated tools from pure mathematics. Surprisingly, this subject has found many applications in other sciences such as physics, chemistry and biology. This talk primarily focuses on understanding the structure of proteins with the help of knot theory. Effort has been made to explain the problems related to protein structure in a language mathematicians can understand and are inspired to answer some of the questions in such an important field.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
-- Legacy page erroneously said "Dr. Amartya Sen"; speaker is Dr. Amartya Kumar Dutta.
(22, 'pi-in-indian-mathematics', 4, 2, 'Pi in Indian Mathematics', 'Dr. Amartya Kumar Dutta', 'Professor, Indian Statistical Institute, Kolkata', '2025-03-13T19:00:00+05:30', 'Pt. Madan Mohan Malviya Hall, Guest House, IISER Pune', 'In this talk, Dr. Amartya Kumar Dutta will delve into the historical significance of Pi (π) in Indian mathematics. He will explore ancient Indian approaches to understanding this irrational constant, with a focus on early methods of approximation and its mathematical and cultural relevance. By examining key works from renowned Indian mathematicians, he will shed light on the evolution of Pi in Indian thought and its contributions to the global mathematical landscape. The session will also touch upon the interplay between mathematics and philosophy in Indian traditions, offering insights into how Pi was understood in various contexts, from geometry to astronomy.

About the speaker: Dr. Amartya Kumar Dutta is a distinguished professor at the Indian Statistical Institute (ISI), Kolkata, with expertise in the history of mathematics and its development in ancient India. His research interests span the intersections of mathematics, culture, and history, with a particular focus on the contributions of Indian mathematicians to global mathematical knowledge. He has published extensively on the history of mathematical concepts and is a recognized authority on the mathematical traditions of ancient India.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(23, 'philosophy-of-mathematics', 4, 4, 'Philosophy of Mathematics', 'Prof. Ravindra Kulkarni', 'Dist. Prof. B.P. Pune', '2023-03-14T19:00:00+05:30', 'CV Raman Auditorium', 'The talk will be an interactive session, leading to philosophical issues about the definition of mathematics and finally arriving at a definition of mathematics.

About the speaker: Prof. Ravindra Kulkarni is a distinguished differential geometer. He was the Guggenheim fellow for the academic year 1980-1981. After his stint as director of Harish Chandra Research Institute, he was also the head of the Mathematics department at IIT Bombay.', 'fpn-1ZklKDI', NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(24, 'mathematical-logic', 4, 4, 'Mathematical Logic', 'Dr. R. Ramanujam', 'Retd. Prof., Institute of Mathematical Sciences, Chennai', '2023-03-11T17:00:00+05:30', 'CV Raman Auditorium', 'Reasoning is considered fundamental to all disciplines, especially mathematics; and yet, logic is not a formal part of most curricula. We suggest that learning some mathematical logic may be helpful for almost all of us, illustrating the idea with some puzzles and examples. We also point to the deep connection between logic and computation.

About the speaker: Prof. Ramanujam is a retired professor of Mathematics at IMSC (Institute of Mathematical Sciences), Chennai. His research interests are mathematical logic, automata theory, security theory and game theory. He also has a special interest in mathematics and science education. He has been awarded the Indira Gandhi prize for the popularization of science in 2020.', 'ZX3Xe2MGIjA', NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(25, 'jugglology', 4, 4, 'Jugglology', 'Prof. Steven Spallone', 'IISER Pune', '2023-03-11T14:00:00+05:30', 'CV Raman Auditorium', 'On the occasion of Pi day celebrations, Prof. Steven Spallone, from IISER Pune''s Mathematics department, will deliver a Jugglology lecture involving a live juggling demonstration.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),

-- Pólya Collective Talks (series 6) — 12 talks, no dates/venues/recordings in source
-- TODO: the legacy Pólya page duplicated the Ambivalency abstract under
-- "Talk on Distribution Theory" (Vivek TA). The abstract is left empty
-- rather than publishing the wrong text; restore from the original source.
(26, 'talk-on-distribution-theory', 6, NULL, 'Talk on Distribution Theory', 'Vivek TA', NULL, NULL, NULL, '', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(27, 'talk-on-ambivalency', 6, NULL, 'Talk on Ambivalency', 'Sushrutha H S', NULL, NULL, NULL, 'A finite group is called ambivalent if every element is conjugate to its inverse. This property is closely tied to the structure of conjugacy classes and has natural consequences in representation theory.

In this talk, we examined ambivalency in two of the most fundamental families of groups: the symmetric groups S_n and the alternating groups A_n. For symmetric groups, ambivalency can be described in terms of cycle decompositions and holds for all n. In contrast, the alternating groups exhibit a more delicate behavior: ambivalency occurs only for certain values of n, and its failure is linked to the splitting of conjugacy classes.

The discussion provided a clear characterization of when A_n is ambivalent, supported by concrete examples, and highlighted how this property reflects deeper aspects of the groups'' internal symmetries. The talk was accessible to anyone familiar with the basics of permutation groups.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(28, 'talk-on-dirichlets-theorem', 6, NULL, 'Talk on Dirichlet''s Theorem', 'Naman Thakkar', NULL, NULL, NULL, 'The set of integers has infinitely many prime elements. For a positive integer m, integers can be partitioned into disjoint classes depending on the remainder an integer leaves upon dividing by m; these are called residue classes modulo m.

A natural question is how the infinitely many primes are distributed into these residue classes. For a given positive integer m, the number of residue classes is m (finite), so at least one class must contain infinitely many primes. Thus, for a given positive integer m, we want to determine which residue classes contain infinitely many primes. Extracting this information directly from the residue classes is difficult. The idea is to "transfer" this information from the residue classes into the group of non-zero complex numbers using structure-preserving maps. Once this is done, the information from complex numbers is extracted using tools from analysis.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(29, 'talk-on-general-topology', 6, NULL, 'Talk on General Topology', 'Eshwar', NULL, NULL, NULL, 'We will look at the problem of lifting continuity from known settings like Euclidean to broader cases and how this leads to the formulation of axioms of topology. We will look at a few different (all equivalent) formalisms which achieve this. This will reveal a deep relation to convergence itself. We will see how sequences are inadequate to describe continuity or convergence in general settings, and as a consequence discuss their generalisations which do the part: nets and filters. And we will see a final formalism based solely on convergence of these new objects. I will reconcile this view with the open-set formalism (most popular, for good reasons). I will discuss continuity and compactness to demonstrate the value of these objects — Tychonoff''s theorem is greatly simplified, for instance. After this we can look at many ramifications of these constructions which are very varied (for example, this can lead to discussion about limits in categories/filtration, filters in logic, and so on).', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(30, 'talk-on-knots', 6, NULL, 'Talk on Knots', 'Sanchit Nayak', NULL, NULL, NULL, 'Knots have been a subject of interest since antiquity, and have led to the development of several mathematical theories. Using the language of topology, one can transform the question "Can this knot be unraveled?" into a rigorous mathematical statement; and using the tools of algebraic topology, one can convert this seemingly difficult problem into a purely algebraic (and more tractable) problem.

In this talk, I will give an overview of the topological methods involved in the study of knots and links. I shall also give an overview of the classification (up to homeomorphism and ambient isotopy) of knots in the plane, the 2-sphere, and the torus. If time permits, I shall also talk about a few special classes of knots in R^3.

The talk is based on a semester project I did in the August 2024 semester, with Prof. Rama Mishra.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(31, 'talk-on-type-theory', 6, NULL, 'Talk on Type Theory', 'Malhar Patel', NULL, NULL, NULL, 'Most mathematics is written informally in natural language, based on set-theoretic foundations. Verifying advanced results can take months, if not years, and require experts from various fields to check every step for correctness.

Could we make this easier by letting a program check the proof for us? Formalizing a mathematical proof which a computer system can verify requires us to use a different foundation of mathematics — type theory.

This introductory talk will cover the basics of type theory, the core concepts of how proof-checkers work, and a live demonstration of the same on the computer.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
-- Legacy heading was "Talk by Jigyas Baruah"; body-derived title "Urn Models" used.
(32, 'urn-models', 6, NULL, 'Urn Models', 'Jigyas Baruah', NULL, NULL, NULL, 'Urn Models are stochastic models that deal with urns and coloured balls, with fixed rules (schema) on how the colour populations change depending on what ball colour is picked from the urn at each turn. The focus of the talk will be to analyse the long-term properties of the colour populations depending on the schema and the starting colour populations. We will be analysing various schemas such as the Pólya-Eggenberger Urn, the Ehrenfest Urn, the Hoppes Urn, and some more.

The prerequisites are fairly low; anyone familiar with introductory probability concepts (random variables, probability distributions, etc.) should be able to easily follow the talk.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(33, 'davenport-constant-talk', 6, NULL, 'The Davenport Constant', 'Abhijeet Mohanty', NULL, NULL, NULL, 'I will share my semester project in combinatorics, related to the Davenport constant. I''ll start with some relevant notation/background, and present the Davenport constant for Z/nZ (cyclic groups) and p-groups. Then I''ll introduce a related constant, and present its calculation for ℤ/nℤ, (ℤ/2ℤ)^n and (ℤ/pℤ + ℤ/pℤ).

The first part requires some familiarity with group theory language, but the main second part is just linear algebra and lots of factorials.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(34, 'analytic-number-theory-talk', 6, NULL, 'Analytic Number Theory', 'Devanshu', NULL, NULL, NULL, 'I''ll be sharing my semester project on Analytic Number Theory. I''ll start by introducing some well-known arithmetical functions and their properties, then introduce the concept of Dirichlet convolution. After that, I''ll prove the Euler Summation formula and show how we can apply these ideas to some problems. No prerequisites are expected as all of these ideas can easily be followed.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(35, 'primes-is-in-p-talk', 6, NULL, 'Primes is in P', 'Gaurav Chandan', NULL, NULL, NULL, 'I will be presenting the paper "Primes is in P", the seminal paper by Agrawal, Kayal and Saxena in which they state the first ever unconditional, deterministic, polynomial time algorithm for primality testing.

I intend to talk a little bit about basic complexity classes (and P vs. NP) and the history and importance of primality testing, and then go through the paper proving everything in as much detail as time will allow. The prerequisites are almost nil and although some exposure to algebra might make things easier, I feel anybody with a bit of mathematical maturity will be able to follow most, if not all, of the talk.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(36, 'turing-1936-paper-talk', 6, NULL, 'Turing''s 1936 Paper', 'Jetharam Bhambhu', NULL, NULL, NULL, 'This talk explores Alan Turing''s groundbreaking 1936 paper that laid the foundation for modern computation theory. Turing introduces the concept of a Turing machine, arguing that any computation performable by a human can be replicated by such a machine. He further demonstrates the existence of a universal machine, capable of simulating any other Turing machine when provided with its description. Finally, using a diagonalization argument, Turing shows that there are questions about the behavior of Turing machines that no machine can decide. This leads to the conclusion that the Entscheidungsproblem is undecidable, establishing the limits of mechanical computation.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30'),
(37, 'hairy-ball-theorem-in-2d', 6, NULL, 'The Hairy Ball Theorem in 2-D', 'Pranjal Jain', NULL, NULL, NULL, 'The surface-level goal of the talk is to present an elementary proof of the Hairy Ball Theorem for the 2-sphere. We will start with the layman formulation of the theorem and gradually formalise it, and this will introduce us to some ideas that are omnipresent in modern geometry and topology. Seeing these ideas come up naturally in the context of the problem is the deeper goal of the talk.

If time permits, a comparison of the present proof with a more standard proof will also be given.

The technical details of the proof will generally be left to the audience, and being able to flesh these out will require familiarity with point-set topology. However, the high-level ideas should be accessible even without this.', NULL, NULL, NULL, 0, '2025-03-14T23:59:59+05:30');

-- ----------------------------------------------------------------------------
-- publications (8 rows)
--   ids 1-5: axiomathica (5 Drive PDFs)
--   ids 6-8: mathzine (3 Drive PDFs)
-- ----------------------------------------------------------------------------
-- TODO: the Axiomathica Sample Paper has no year in the legacy source;
-- assigned 2025 (the page it appears on) to satisfy publications.year NOT NULL.
INSERT INTO publications (id, collection, year, kind, title, file_provider, file_ref, sort_order) VALUES
(1, 'axiomathica', 2025, 'question', 'Axiomathica 2025 Question Paper', 'external', 'https://drive.google.com/file/d/1nVZhJuvyreHJ8e2-sJN6Ut2fd3-GjctA/view?usp=sharing', 1),
(2, 'axiomathica', 2025, 'solutions', 'Axiomathica 2025 Solutions', 'external', 'https://drive.google.com/file/d/1TPw6W7l_u_KYnL0n5I1Iw5RU1PnPM-zD/view?usp=sharing', 2),
(3, 'axiomathica', 2024, 'question', 'Axiomathica 2024 Question Paper', 'external', 'https://drive.google.com/file/d/1FWPZ0aHGIR2M209eq7qglCO6bh6FECxj/view?usp=sharing', 3),
(4, 'axiomathica', 2024, 'solutions', 'Axiomathica 2024 Solutions', 'external', 'https://drive.google.com/file/d/1fvfjvuiZJzzYpsgZEFSp2WRS06YUO6CF/view?usp=sharing', 4),
(5, 'axiomathica', 2025, 'sample', 'Axiomathica Sample Paper', 'external', 'https://drive.google.com/file/d/1PuMTicYM-MkTu_0WaGLgEuvOK7NI4yde/view?usp=sharing', 5),
(6, 'mathzine', 2023, 'issue', 'Mathzine 2023', 'external', 'https://drive.google.com/file/d/1sgJtElt4FUVNpNPFk7bC8Afh6kmVUHVS/view?usp=drive_link', 1),
(7, 'mathzine', 2019, 'issue', 'Mathzine 2019', 'external', 'https://drive.google.com/file/d/1FQpNBWrgJg-BvWjSKiz2NKEL9gUMOmWy/view?usp=drive_link', 2),
(8, 'mathzine', 2018, 'issue', 'Mathzine 2018', 'external', 'https://drive.google.com/file/d/1vJA3CPbWHDRbNmSXtEjsaoBQxT5FvDMU/view?usp=sharing', 3);

-- ----------------------------------------------------------------------------
-- team_members (42 rows)
--   ids 1-15  -> 2024-25 (is_current_year = 1; canonical source: the
--                2024-25 roster page. The general About page drifted to
--                "Ieshaan Saha — Design, Atif Akbar Biswas — Outreach";
--                Atif is included as Outreach per the About page, while
--                Design keeps the 2024-25 page's Aditya Kumar + Ritobhash
--                Bhattacharya. No 2025-26 roster exists.)
--   ids 16-29 -> 2023-24 (role tags in the legacy source were positional
--                headings; pairing here is best-effort)
--   ids 30-42 -> 2022-23
-- Unicode math-bold names were normalized to plain ASCII; all photo_* NULL.
-- ----------------------------------------------------------------------------
INSERT INTO team_members (id, academic_year, is_current_year, name, role, category, blurb, photo_provider, photo_ref, sort_order) VALUES
-- 2024-25 (current)
(1, '2024-25', 1, 'Anurag Tamuli', 'Club Co-ordinator', 'core', 'Unironically loves elevator music', NULL, NULL, 1),
(2, '2024-25', 1, 'Saranya Ray', 'Club Co-ordinator', 'core', 'Was asked about identities in a sociology class once, answered with the mathematical identities he knew.', NULL, NULL, 2),
(3, '2024-25', 1, 'Yash Dadhwal', 'Club Co-ordinator', 'core', '"Ask him 3 × 4? Zero, obviously. He''s not wrong — he''s just vibing in Z/12Z"', NULL, NULL, 3),
(4, '2024-25', 1, 'Dr. Kaneenika Sinha', 'Faculty Co-ordinator', 'core', '', NULL, NULL, 4),
(5, '2024-25', 1, 'Aditya Kumar', 'Design Team', 'team', '', NULL, NULL, 10),
(6, '2024-25', 1, 'Ritobhash Bhattacharya', 'Design Team', 'team', '', NULL, NULL, 11),
(7, '2024-25', 1, 'Akshat Patodia', 'Logistics Team', 'team', '', NULL, NULL, 12),
(8, '2024-25', 1, 'Yojit Kumar', 'Logistics Team', 'team', '', NULL, NULL, 13),
(9, '2024-25', 1, 'Sindhuja T', 'Mathzine', 'team', '', NULL, NULL, 14),
(10, '2024-25', 1, 'Abhijeet Mohanty', 'Content Creation', 'team', '', NULL, NULL, 15),
(11, '2024-25', 1, 'Shreya Pandey', 'Content Creation', 'team', '', NULL, NULL, 16),
(12, '2024-25', 1, 'Vishwabharathi H. Shastry', 'Content Creation', 'team', '', NULL, NULL, 17),
(13, '2024-25', 1, 'Nachiketa S. Kulkarni', 'Media & Publicity', 'team', '', NULL, NULL, 18),
(14, '2024-25', 1, 'Rajat Gupta', 'Web Development Team', 'team', '', NULL, NULL, 19),
(15, '2024-25', 1, 'Atif Akbar Biswas', 'Outreach', 'team', '', NULL, NULL, 20),

-- 2023-24
(16, '2023-24', 0, 'Gurjot Singh', 'Coordinator', 'core', '', NULL, NULL, 1),
(17, '2023-24', 0, 'Jigyas Baruah', 'Coordinator', 'core', '', NULL, NULL, 2),
(18, '2023-24', 0, 'Vivek TA', 'Coordinator', 'core', '', NULL, NULL, 3),
(19, '2023-24', 0, 'Hasan Dhila', 'Design', 'team', '', NULL, NULL, 10),
(20, '2023-24', 0, 'Manas Anmol', 'Core Team', 'team', '', NULL, NULL, 11),
(21, '2023-24', 0, 'Arya Dandagaval', 'Core Team', 'team', '', NULL, NULL, 12),
(22, '2023-24', 0, 'Aaditya Gopal', 'Logistics', 'team', '', NULL, NULL, 13),
(23, '2023-24', 0, 'Krishna Saproo', 'Logistics', 'team', '', NULL, NULL, 14),
(24, '2023-24', 0, 'Aviral Vaish', 'Core Team', 'team', '', NULL, NULL, 15),
(25, '2023-24', 0, 'Vaishnavi Dharmadhikari', 'Design and Publicity', 'team', '', NULL, NULL, 16),
(26, '2023-24', 0, 'Rachit Pratham', 'Design and Publicity', 'team', '', NULL, NULL, 17),
(27, '2023-24', 0, 'Harshal Patil', 'Design and Publicity', 'team', '', NULL, NULL, 18),
(28, '2023-24', 0, 'Shrey Mukund', 'Website', 'team', '', NULL, NULL, 19),
(29, '2023-24', 0, 'Gaurav Verma', 'Website', 'team', '', NULL, NULL, 20),

-- 2022-23
(30, '2022-23', 0, 'Heerak', 'Co-ordinator', 'core', '', NULL, NULL, 1),
(31, '2022-23', 0, 'Padmapriya', 'Co-ordinator', 'core', '', NULL, NULL, 2),
(32, '2022-23', 0, 'Prasanna', 'Co-ordinator', 'core', '', NULL, NULL, 3),
(33, '2022-23', 0, 'Baskar Balasubramanian', 'Faculty Co-ordinator', 'core', '', NULL, NULL, 4),
(34, '2022-23', 0, 'Karthik Vasisht', 'Core Team', 'team', '', NULL, NULL, 10),
(35, '2022-23', 0, 'Aravind R', 'Core Team', 'team', '', NULL, NULL, 11),
(36, '2022-23', 0, 'Sreedev Manikoth', 'Core Team', 'team', '', NULL, NULL, 12),
(37, '2022-23', 0, 'Amruthamshu A K', 'Core Team', 'team', '', NULL, NULL, 13),
(38, '2022-23', 0, 'Yash Gupta', 'Core Team', 'team', '', NULL, NULL, 14),
(39, '2022-23', 0, 'Jetharam Bambhu', 'Core Team', 'team', '', NULL, NULL, 15),
(40, '2022-23', 0, 'Shrey Mukund', 'Core Team', 'team', '', NULL, NULL, 16),
(41, '2022-23', 0, 'Shreyas Pai', 'Core Team', 'team', '', NULL, NULL, 17),
(42, '2022-23', 0, 'Amoghavarsha A V', 'Core Team', 'team', '', NULL, NULL, 18);

-- ----------------------------------------------------------------------------
-- site_settings (16 keys; stale 2025 Pi-Week registration URL deliberately
-- omitted)
-- ----------------------------------------------------------------------------
INSERT INTO site_settings (key, value) VALUES
('site_name', 'Maths Club IISER Pune'),
('contact_email', 'maths@sac.iiserpune.ac.in'),
('alumni_contact_email', 'maths.coordinator@sac.iiserpune.ac.in'),
('current_academic_year', '2024-25'),
('social_instagram', 'https://www.instagram.com/mathclub.iiserpune/'),
('social_youtube', 'https://www.youtube.com/channel/UCLw5n4g1J-SV6fQPmo2D0Yg'),
('social_discord', 'https://discord.gg/CXbvCFsJm7'),
('instagram_handle', '@mathclub.iiserpune'),
('axiomathica_registration_url', 'https://docs.google.com/forms/d/e/1FAIpQLSemTiavMVPIEtqSQ-Ev5fS84at6l5g7CFDKd0TnQmr086Vc1w/viewform?usp=sharing&ouid=103268987976815809481'),
('axiomathica_registration_open', '1'),
('axiomathica_year', '2026'),
('axiomathica_exam_date', '2026-03-01'),
('axiomathica_exam_venue', 'Lecture Hall Complex, IISER Pune'),
('axiomathica_fee', '₹150'),
('axiomathica_registration_label', 'Axiomathica 2026 Application form'),
('alumni_page_url', 'https://sites.iiserpune.ac.in/~mathphd/alumni/bsms.html');

-- ----------------------------------------------------------------------------
-- search_index rebuild (published rows only; column order matches
-- migrations/0001_init.sql: entity_type, entity_id, url, year, series, title,
-- subtitle, body). Markdown markers are stripped lightly; no HTML is emitted.
-- INVARIANT: draft events/talks (is_draft = 1) are excluded by the WHERE
-- clauses below — the draft `pi-day-2025` event (id 2) must never appear.
-- ----------------------------------------------------------------------------

-- Published events (8 of 9)
INSERT INTO search_index (entity_type, entity_id, url, year, series, title, subtitle, body)
SELECT
  'event',
  e.id,
  '/events/' || e.slug,
  CAST(e.edition_year AS TEXT),
  COALESCE(s.slug, ''),
  e.title,
  COALESCE(NULLIF(e.venue, ''), s.name, ''),
  TRIM(
    REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
      e.summary_md
      || ' ' || COALESCE((
        SELECT group_concat(
          es.title || CASE WHEN es.abstract_md <> '' THEN '. ' || es.abstract_md ELSE '' END,
          ' '
        )
        FROM (SELECT title, abstract_md FROM event_sessions WHERE event_id = e.id ORDER BY sort_order ASC, id ASC) es
      ), ''),
      '### ', ''), '## ', ''), '**', ''), '`', ''), char(13), ''), char(10), ' ')
  )
FROM events e
LEFT JOIN event_series s ON s.id = e.series_id
WHERE e.is_draft = 0;

-- Published talks (all 37)
INSERT INTO search_index (entity_type, entity_id, url, year, series, title, subtitle, body)
SELECT
  'talk',
  t.id,
  '/talks/' || t.slug,
  CASE WHEN t.delivered_on IS NOT NULL THEN substr(t.delivered_on, 1, 4) END,
  COALESCE(ts.slug, ''),
  t.title,
  t.speaker_name || COALESCE(' — ' || t.speaker_affiliation, ''),
  TRIM(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(
    t.abstract_md,
    '### ', ''), '## ', ''), '**', ''), '`', ''), char(13), ''), char(10), ' '))
FROM talks t
LEFT JOIN talk_series ts ON ts.id = t.series_id
WHERE t.is_draft = 0;

-- Publications (8)
INSERT INTO search_index (entity_type, entity_id, url, year, series, title, subtitle, body)
SELECT
  'publication',
  p.id,
  CASE p.collection WHEN 'mathzine' THEN '/mathzine' ELSE '/axiomathica' END,
  CAST(p.year AS TEXT),
  p.collection,
  p.title,
  CASE p.collection WHEN 'mathzine' THEN 'Mathzine' ELSE 'Axiomathica' END,
  ''
FROM publications p;

-- Team members (42; first four digits of academic_year as year)
INSERT INTO search_index (entity_type, entity_id, url, year, series, title, subtitle, body)
SELECT
  'team',
  tm.id,
  '/about?year=' || tm.academic_year,
  substr(tm.academic_year, 1, 4),
  'team',
  tm.name,
  tm.role || ' · ' || tm.academic_year,
  TRIM(tm.role || ' — ' || tm.academic_year || CASE WHEN tm.blurb <> '' THEN '. ' || tm.blurb ELSE '' END)
FROM team_members tm;

-- Static pages (7)
INSERT INTO search_index (entity_type, entity_id, url, year, series, title, subtitle, body) VALUES
('page', 'home', '/', NULL, NULL, 'Maths Club IISER Pune', 'Home', 'Maths Club at IISER Pune — events, talks, Axiomathica, Mathzine, and the team. Pi-Week, π-Day, May 12 Initiative, Integration Bee, MS Talk Series and Pólya Collective talks.'),
('page', 'about', '/about', NULL, NULL, 'About the Maths Club', 'Team, academic year rosters and contact', 'About the Maths Club at IISER Pune, team rosters by academic year 2022-23, 2023-24 and 2024-25, club and faculty coordinators, and contact emails.'),
('page', 'events', '/events', NULL, NULL, 'Events', 'Pi-Week / π-Day, May 12 Initiative, Integration Bee, Sudoku Contest', 'Maths Club events including Pi-Week and π-Day, the May 12 Initiative, Integration Bee, and the Sudoku Contest.'),
('page', 'talks', '/talks', NULL, NULL, 'Talks', 'Student Talks, Let''s Talk Math, MS Talk Series, π-Day Talks, Professor Talks, Pólya Collective Talks', 'Archive of Maths Club talks: Student Talks, Let''s Talk Math, the MS Talk Series, π-Day Talks, Professor Talks, and Pólya Collective Talks.'),
('page', 'axiomathica', '/axiomathica', NULL, NULL, 'Axiomathica', 'Inter-college mathematics contest', 'Axiomathica mathematics contest question papers, solutions, sample paper, registration and exam details.'),
('page', 'mathzine', '/mathzine', NULL, NULL, 'Mathzine', 'Maths Club magazine', 'Mathzine, the Maths Club magazine — issues from 2018, 2019 and 2023 as downloadable PDFs.'),
('page', 'search', '/search', NULL, NULL, 'Search', 'Search events, talks, publications, team and pages', 'Search the Maths Club archive across events, talks, publications, team members and pages.');

COMMIT;

PRAGMA foreign_keys = ON;

-- ============================================================================
-- VERIFICATION NOTES (expected counts after a clean apply)
-- ============================================================================
--   event_series   4
--   talk_series    6
--   events         9   (8 published + 1 draft: `pi-day-2025`, id 2)
--   event_sessions 11  (2 for pi-week-2025, 7 for pi-day-2023, 2 for may-12-2023)
--   talks          37  (3 student, 2 let's-talk-math, 10 MS, 3 professor,
--                       7 pi-day, 12 Pólya — all is_draft = 0)
--   publications   8   (5 axiomathica, 3 mathzine)
--   team_members   42  (15 for 2024-25 [is_current_year=1], 14 for 2023-24,
--                       13 for 2022-23)
--   site_settings  16
--   search_index   102 (8 published events + 37 talks + 8 publications
--                       + 42 team members + 7 static pages)
--   announcements  0   (intentionally untouched by this seed)
--
-- Manual checks (run after applying migrations/0001_init.sql + seed.sql):
--   * Re-run seed.sql; all counts above stay identical (idempotent).
--   * SELECT COUNT(*) FROM search_index WHERE entity_type = 'event'
--     AND (url = '/events/pi-day-2025' OR entity_id = 2);  -- must be 0 (draft excluded)
--   * SELECT COUNT(*) FROM events WHERE is_draft = 1;  -- must be 1
--   * SELECT entity_type, COUNT(*) FROM search_index GROUP BY entity_type
--     ORDER BY entity_type;  -- event 8, page 7, publication 8, talk 37, team 42
--   * FTS smoke: SELECT entity_type, title FROM search_index
--     WHERE search_index MATCH '"basel"*';  -- finds the Basel Problem talk
--   * PRAGMA foreign_key_check;  -- must return no rows
--   * SELECT COUNT(*) FROM events WHERE registration_url IS NOT NULL;
--     -- must be 0 (stale 2025 Pi-Week forms stripped)
--   * Confirm no 'meet.google.com' or 'forms.gle' or 'sitesv-images-rt'
--     substring exists anywhere in the seeded tables.
--
-- TODO (duplicated Drive slides link, flagged per SPEC.md Slice 6):
--   Google Drive file id `1Uc3dnEtT77CZf-y_Wy6DeLQIuKgyFj33` was linked as
--   "Slides of the Talk" on BOTH:
--     - talks id 3  `/talks/vector-fields-bundles-and-the-hairy-ball-theorem`
--     - talks id 5  `/talks/math-with-pictures`
--   At least one attribution is wrong. Per the extraction recommendation it
--   is attributed to `vector-fields-bundles-and-the-hairy-ball-theorem` only;
--   `math-with-pictures` has slides_provider/slides_ref left NULL. Confirm
--   ownership with the club before re-enabling it on either talk.
-- ============================================================================
