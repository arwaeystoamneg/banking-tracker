/**
 * Sexual harassment prevention modules: deliberately long, but the content is accurate (California, 2026) and the
 * course says plainly that it is an internal refresher, not the state-required certified training.
 */

export interface TrainingSlide {
  heading: string;
  body: string[];
}

export interface TrainingQuestion {
  question: string;
  options: string[];
  answer: number;
  explain: string;
}

export interface TrainingModule {
  id: string;
  title: string;
  /** What the module claims to take. */
  minutes: number;
  slides: TrainingSlide[];
  quiz: TrainingQuestion[];
}

/** Seconds a slide must stay open before Next unlocks. */
export const SECONDS_PER_SLIDE = 20;

export const ATTESTATION =
  "I acknowledge that I have completed every module of the Sexual Harassment Prevention Training in full, that I read each slide in its entirety, that I understand how to report harassment, and that retaliation is prohibited.";

export const TRAINING_MODULES: TrainingModule[] = [
  {
    id: "welcome",
    title: "Module 1: Welcome and Course Orientation",
    minutes: 14,
    slides: [
      {
        heading: "Welcome to the course",
        body: [
          "Welcome to Sexual Harassment Prevention Training. This course has eight modules. Each module has several slides and ends with a knowledge check.",
          "You must stay on every slide for the full required reading time. The Next button stays disabled until the timer finishes and you tick the box confirming you read the slide.",
          "Knowledge checks need a score of 100%. If you miss any question, you will retake that module's whole knowledge check.",
        ],
      },
      {
        heading: "Why this course exists",
        body: [
          "Everyone on this team deserves to work without harassment: at the table, in the cardroom, on a trip, in a group chat, or anywhere else work happens.",
          "Banking puts us around players, floor staff, dealers and each other for long late-night sessions. Those settings can blur lines. This course sets out where the lines are and what to do when someone crosses one.",
        ],
      },
      {
        heading: "What this course is and is not",
        body: [
          "This is an internal team refresher. It is not a certified course, and finishing it does not by itself meet California's legal training requirement.",
          "Under California Government Code §12950.1, employers with five or more employees must give supervisors at least two hours of interactive training and other employees at least one hour, within six months of hire or promotion and every two years after.",
          "The California Civil Rights Department (CRD) publishes free online courses that meet that requirement. Ask Ray if you need the official version.",
        ],
      },
      {
        heading: "How to navigate",
        body: [
          "Use the Next button at the bottom of each slide. You cannot skip ahead. Closing a module saves the furthest slide you reached, but the reading timer starts again on every slide you open.",
          "When a module is done it gets a check mark in the training drop-down. After all eight modules, you will sign a final acknowledgement by typing your full name and the acknowledgement statement exactly as written.",
        ],
      },
      {
        heading: "Course expectations",
        body: [
          "Please give each slide your full attention. Find a quiet place. Do not do this course while banking a table.",
          "Thank you for your patience and for helping keep this team a respectful place to work.",
        ],
      },
    ],
    quiz: [
      {
        question: "What score is needed to pass each knowledge check?",
        options: ["70%", "80%", "90%", "100%"],
        answer: 3,
        explain: "Every knowledge check needs 100%.",
      },
      {
        question: "Does finishing this internal course meet California's legal training requirement on its own?",
        options: ["Yes", "No. It is an internal refresher; the CRD offers the official courses."],
        answer: 1,
        explain: "This course is a refresher, not certified training.",
      },
      {
        question: "Where does this course apply?",
        options: ["Only inside the cardroom", "Only during paid hours", "Anywhere work happens, including trips and group chats"],
        answer: 2,
        explain: "Work conduct follows the work: tables, trips, chats and team events.",
      },
    ],
  },
  {
    id: "definitions",
    title: "Module 2: What Is Sexual Harassment?",
    minutes: 22,
    slides: [
      {
        heading: "The legal framework",
        body: [
          "In California, the Fair Employment and Housing Act (FEHA, Government Code §12940) prohibits harassment because of sex, among other protected characteristics.",
          "\"Because of sex\" includes gender, gender identity, gender expression, sexual orientation, pregnancy, childbirth, breastfeeding and related medical conditions.",
          "Federal law (Title VII of the Civil Rights Act of 1964) also prohibits sexual harassment. California's protections are broader in several ways.",
        ],
      },
      {
        heading: "Harassment does not have to be sexual",
        body: [
          "Sexual harassment does not need sexual desire. Hostile comments aimed at someone because of their gender, such as saying women can't count cards or calling someone names because of how they express their gender, can be sexual harassment.",
          "Behavior can be harassment whether or not the person meant any harm. What matters is the conduct and its effect.",
        ],
      },
      {
        heading: "Two main types",
        body: [
          "Quid pro quo (\"this for that\"): when a job benefit, such as hours, pay, a seat, a trip or staying on the team, is tied to accepting sexual conduct, or a penalty follows refusing it. A single instance is enough.",
          "Hostile work environment: unwelcome conduct because of sex that is severe or pervasive enough to make the work environment intimidating, hostile or offensive to a reasonable person in the same position.",
        ],
      },
      {
        heading: "\"Severe or pervasive\" in California",
        body: [
          "California Government Code §12923 (added in 2019) clarifies that a single incident of harassing conduct can be enough to create a hostile work environment if it unreasonably interferes with someone's work.",
          "The law also says the legal standard doesn't vary by type of workplace. \"That's just how card rooms are\" is not a defense.",
        ],
      },
      {
        heading: "Who is protected",
        body: [
          "FEHA's harassment protections cover employees, applicants, unpaid interns, volunteers, and people providing services under a contract.",
          "That means everyone who banks, sweats a session, drives on a trip, or helps out in any capacity is covered, whatever their role in this app.",
        ],
      },
      {
        heading: "Who can harass",
        body: [
          "Anyone can be a harasser: a supervisor, a teammate, a backer, a player at the table, a dealer, floor staff, or a vendor.",
          "Harassment can happen between people of any gender, including people of the same gender.",
        ],
      },
    ],
    quiz: [
      {
        question: "Does sexual harassment require sexual desire?",
        options: ["Yes, always", "No. Hostility because of gender can be sexual harassment."],
        answer: 1,
        explain: "Gender-based hostility counts, with or without sexual interest.",
      },
      {
        question: "A backer says a player will get more trips if they go on a date with him. What type of harassment is this?",
        options: ["Hostile work environment only", "Quid pro quo", "Not harassment, because no one was fired"],
        answer: 1,
        explain: "Tying a work benefit to sexual conduct is quid pro quo, even once.",
      },
      {
        question: "Under California law, can a single incident create a hostile work environment?",
        options: ["No, it must be repeated", "Yes, if it is serious enough"],
        answer: 1,
        explain: "Government Code §12923 says one incident can be sufficient.",
      },
      {
        question: "Are unpaid volunteers and contractors protected from harassment under FEHA?",
        options: ["Yes", "No"],
        answer: 0,
        explain: "FEHA's harassment protections extend to them.",
      },
    ],
  },
  {
    id: "examples",
    title: "Module 3: Recognizing Harassing Conduct",
    minutes: 25,
    slides: [
      {
        heading: "Verbal conduct",
        body: [
          "Examples: sexual jokes, comments about someone's body or clothes, repeated requests for dates after a no, sexual nicknames, slurs, questions about someone's sex life, and comments about gender or orientation meant to demean.",
          "Saying \"it was just a joke\" does not change the effect on the person who heard it.",
        ],
      },
      {
        heading: "Visual conduct",
        body: [
          "Examples: sexually explicit images, memes, videos or messages; suggestive gestures; leering.",
          "This includes anything shared in the team's group chats, DMs, or on a phone screen shown at the table.",
        ],
      },
      {
        heading: "Physical conduct",
        body: [
          "Examples: unwanted touching, hugging, brushing against someone, massaging shoulders, blocking someone's path, or standing uncomfortably close.",
          "Sexual assault is a crime as well as harassment. If you are in danger, call 911 first.",
        ],
      },
      {
        heading: "Digital conduct",
        body: [
          "Harassment does not stop when a session ends. Late-night texts, unwanted DMs, sharing someone's photo without consent, and comments on social media can all be harassment when they connect to work.",
          "Remember that messages are permanent and can be forwarded.",
        ],
      },
      {
        heading: "At the table",
        body: [
          "Players sometimes harass the person banking, especially after losing hands. Comments about a banker's looks, gender or body, or sexual remarks made as \"table talk\", are harassment even when they come from a customer.",
          "You do not have to put up with it to keep the game going. See Module 6 on reporting and Module 5 on intervening.",
        ],
      },
      {
        heading: "On trips",
        body: [
          "Trips mean shared cars, hotels, meals and long nights. The same standards apply in a hotel lobby at 4 a.m. as at the table.",
          "Pressure to share a room, drink, or join after-hours plans can become harassment when it is unwelcome and connected to the trip.",
        ],
      },
      {
        heading: "Abusive conduct",
        body: [
          "California's required training must also cover \"abusive conduct\": malicious conduct a reasonable person would find hostile and unrelated to legitimate business interests, such as repeated insults, threats, or deliberately sabotaging someone's work.",
          "Abusive conduct isn't always illegal on its own, but it is never acceptable here.",
        ],
      },
    ],
    quiz: [
      {
        question: "A player at the table makes repeated comments about the banker's body. Is that harassment, even though it comes from a customer?",
        options: ["No, customers can't harass", "Yes"],
        answer: 1,
        explain: "Non-employees, including players, can harass.",
      },
      {
        question: "A teammate shares a sexually explicit meme in the team group chat \"as a joke\". Is that potentially harassment?",
        options: ["Yes", "No, it was a joke", "Only if someone complains in writing"],
        answer: 0,
        explain: "Intent doesn't decide it; the effect on others does.",
      },
      {
        question: "Do the same standards apply on a trip after the session ends?",
        options: ["No, off the clock is off limits", "Yes"],
        answer: 1,
        explain: "Conduct connected to work, including trips, is covered.",
      },
    ],
  },
  {
    id: "consent",
    title: "Module 4: Unwelcome Conduct, Consent and Power",
    minutes: 18,
    slides: [
      {
        heading: "What \"unwelcome\" means",
        body: [
          "Conduct is unwelcome if the person did not invite it and regards it as undesirable or offensive.",
          "Going along with something is not the same as welcoming it. People often laugh, stay quiet or play along because they feel they have to.",
        ],
      },
      {
        heading: "Silence is not consent",
        body: [
          "Not saying no doesn't mean yes. Someone may stay quiet because of the power difference, fear of losing hours or seats, or not wanting to cause a scene at a live table.",
          "If you are not sure whether something is welcome, don't do it.",
        ],
      },
      {
        heading: "Power differences",
        body: [
          "Backers, people who set pay, people who decide who goes on trips, and anyone with admin access hold power over others. That raises the stakes of any romantic or sexual attention.",
          "People with that power have a higher responsibility to keep things professional.",
        ],
      },
      {
        heading: "Relationships at work",
        body: [
          "Consensual relationships between adults are not harassment. But if one person has power over the other's pay, hours or trips, it should be disclosed to Ray so decisions can be made fairly.",
          "When a relationship ends, retaliation or continued unwanted contact can become harassment.",
        ],
      },
      {
        heading: "Alcohol and late nights",
        body: [
          "Alcohol does not excuse harassment. A person who is intoxicated cannot meaningfully consent.",
          "Look out for each other on long nights and trips.",
        ],
      },
    ],
    quiz: [
      {
        question: "A teammate laughed along with sexual jokes. Does that prove the jokes were welcome?",
        options: ["Yes", "No"],
        answer: 1,
        explain: "Going along with conduct isn't the same as welcoming it.",
      },
      {
        question: "Who has a higher responsibility to keep things professional?",
        options: ["People with power over others' pay, hours or trips", "Newest team members", "Nobody in particular"],
        answer: 0,
        explain: "Power raises the stakes of any attention.",
      },
      {
        question: "Does being drunk excuse harassing behavior?",
        options: ["Yes, partly", "No"],
        answer: 1,
        explain: "Alcohol is never an excuse.",
      },
    ],
  },
  {
    id: "bystander",
    title: "Module 5: Bystander Intervention",
    minutes: 20,
    slides: [
      {
        heading: "Why bystanders matter",
        body: [
          "Most harassment happens in front of other people. A bystander who acts, even in a small way, can stop it, support the person targeted, and show that it isn't acceptable here.",
          "You never have to put yourself in danger to intervene.",
        ],
      },
      {
        heading: "The five Ds",
        body: [
          "Distract: interrupt the situation, for example by asking a question, calling for a break, or changing the subject.",
          "Delegate: get help from someone else, such as floor staff, security, Ray, or an admin.",
          "Document: if it is safe and someone is already helping, write down what you saw, with times and details.",
          "Delay: check in with the person afterwards. Ask if they're okay and what they need.",
          "Direct: if it is safe, say something clearly, for example: \"That's not okay. Knock it off.\"",
        ],
      },
      {
        heading: "At the table",
        body: [
          "If a player is harassing the person banking, you can call the floor, take over the conversation, or suggest a break.",
          "Floor staff and security exist to deal with this. Bringing them in is not making a scene.",
        ],
      },
      {
        heading: "In the group chat",
        body: [
          "A simple \"not cool\" or \"let's keep it professional\" can reset a chat. You can also message the person who was targeted privately to show support.",
          "Don't forward or screenshot harassing content except to report it.",
        ],
      },
      {
        heading: "After you intervene",
        body: [
          "Follow the targeted person's lead about what happens next, but remember that serious incidents need to be reported so they can be addressed.",
          "Retaliation against a bystander who speaks up or reports is prohibited.",
        ],
      },
    ],
    quiz: [
      {
        question: "Which of these is NOT one of the five Ds of bystander intervention?",
        options: ["Distract", "Delegate", "Debate", "Delay"],
        answer: 2,
        explain: "The five Ds are Distract, Delegate, Document, Delay and Direct.",
      },
      {
        question: "Do you have to confront a harasser directly to be a good bystander?",
        options: ["Yes", "No, you can choose a safe option"],
        answer: 1,
        explain: "Distracting, delegating, documenting and checking in all help.",
      },
      {
        question: "A player is harassing your teammate who is banking. What is a good option?",
        options: ["Ignore it to keep the game going", "Call floor staff or suggest a break", "Join in to lighten the mood"],
        answer: 1,
        explain: "Delegating to the floor is a safe, effective step.",
      },
    ],
  },
  {
    id: "reporting",
    title: "Module 6: How to Report",
    minutes: 16,
    slides: [
      {
        heading: "Report early",
        body: [
          "You can report harassment you experience or witness. You don't have to wait until it is \"bad enough\", and you don't need proof to report.",
          "Early reports let problems be fixed before they grow.",
        ],
      },
      {
        heading: "Who to tell",
        body: [
          "Tell Ray, or any admin on the team. If the concern is about Ray, you can still report it, and you can go directly to the state agencies listed on the next slide.",
          "At a cardroom, you can also tell floor staff or security right away about a player or staff member.",
        ],
      },
      {
        heading: "Outside agencies",
        body: [
          "You may file a complaint with the California Civil Rights Department (CRD). Generally, you have three years from the last act of harassment to file with the CRD.",
          "You may also file with the federal Equal Employment Opportunity Commission (EEOC), which generally has shorter deadlines (180 or 300 days).",
          "Using these options does not require reporting internally first.",
        ],
      },
      {
        heading: "What to include",
        body: [
          "If you can, note what happened, who was involved, when and where, who saw it, and any messages or images. Write it down soon after, while it's fresh.",
          "Don't let missing details stop you from reporting.",
        ],
      },
      {
        heading: "What happens next",
        body: [
          "Reports are taken seriously and looked into promptly and fairly. Information is shared only with the people who need it to address the report.",
          "Appropriate action will be taken where conduct is found to be inappropriate, whether or not it rises to the level of illegal harassment.",
        ],
      },
    ],
    quiz: [
      {
        question: "Do you need proof before reporting harassment?",
        options: ["Yes", "No"],
        answer: 1,
        explain: "Report what you know; looking into it is the next step.",
      },
      {
        question: "Generally, how long do you have to file a complaint with the California CRD?",
        options: ["30 days", "6 months", "1 year", "3 years"],
        answer: 3,
        explain: "Generally three years from the last act.",
      },
      {
        question: "Must you report internally before going to the CRD or EEOC?",
        options: ["Yes", "No"],
        answer: 1,
        explain: "Outside agencies don't require an internal report first.",
      },
    ],
  },
  {
    id: "retaliation",
    title: "Module 7: Retaliation Is Prohibited",
    minutes: 15,
    slides: [
      {
        heading: "What retaliation is",
        body: [
          "Retaliation is any negative action taken because someone reported harassment, took part in an investigation, or opposed harassment.",
          "It is prohibited under FEHA and under this team's rules, even if the original report isn't confirmed, as long as it was made in good faith.",
        ],
      },
      {
        heading: "What it can look like",
        body: [
          "Examples: cutting someone's hours, sessions or trips; changing their pay or backing; leaving them out of the group chat; spreading rumors; giving them worse seats or tables; or freezing or downgrading their account in this app.",
          "Retaliation can be subtle. Pay attention to how decisions affect people who have spoken up.",
        ],
      },
      {
        heading: "Protecting witnesses",
        body: [
          "People who support a report, act as witnesses, or intervene as bystanders are protected too.",
          "If you think you are facing retaliation, report it the same way you would report harassment.",
        ],
      },
    ],
    quiz: [
      {
        question: "A teammate reports harassment in good faith, but it can't be confirmed. Can their hours be cut because of the report?",
        options: ["Yes", "No"],
        answer: 1,
        explain: "Good-faith reports are protected whether or not they're confirmed.",
      },
      {
        question: "Which of these could be retaliation?",
        options: ["Leaving someone off trips after they reported", "Freezing their app account after they reported", "Both"],
        answer: 2,
        explain: "Any negative action because of a report can be retaliation.",
      },
    ],
  },
  {
    id: "review",
    title: "Module 8: Review and Commitment",
    minutes: 12,
    slides: [
      {
        heading: "Key takeaways",
        body: [
          "Harassment because of sex includes gender, gender identity, gender expression, sexual orientation and pregnancy. It can be verbal, visual, physical or digital.",
          "It can come from anyone: teammates, backers, players, dealers or staff. It is covered at the table, on trips and in chats.",
        ],
      },
      {
        heading: "Your role",
        body: [
          "Treat everyone with respect. If something might be unwelcome, don't do it. If you see something, use one of the five Ds. If it happens to you, report it.",
          "Never retaliate against anyone who reports or supports a report.",
        ],
      },
      {
        heading: "Resources",
        body: [
          "Internal: Ray, or any admin on the team.",
          "California Civil Rights Department (CRD): calcivilrights.ca.gov.",
          "U.S. Equal Employment Opportunity Commission (EEOC): eeoc.gov.",
          "In an emergency, call 911.",
        ],
      },
      {
        heading: "Before your final acknowledgement",
        body: [
          "After this module's knowledge check you'll be asked to sign a final acknowledgement by typing your full name and the acknowledgement statement exactly as written, including punctuation.",
          "Thank you for completing the training.",
        ],
      },
    ],
    quiz: [
      {
        question: "If you're unsure whether a comment would be welcome, what should you do?",
        options: ["Say it and see", "Don't say it"],
        answer: 1,
        explain: "When in doubt, leave it out.",
      },
      {
        question: "Which is a correct reporting option?",
        options: ["Ray or an admin", "The CRD", "The EEOC", "All of the above"],
        answer: 3,
        explain: "Internal and external options are all available.",
      },
    ],
  },
];

export const TOTAL_MINUTES = TRAINING_MODULES.reduce((sum, module) => sum + module.minutes, 0);
