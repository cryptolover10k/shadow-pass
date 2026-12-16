/**
 * Canned answers for the Private Health AI demo. Keyword-matched, deliberately
 * general and safe; every response carries the disclaimer. This is a payment
 * demo, not a medical product.
 */
export const DISCLAIMER =
  "This is general health information from a demo with canned answers, not medical advice. " +
  "Talk to a qualified clinician about your own situation, and seek urgent care for emergencies.";

export const SUGGESTED_QUESTIONS = [
  "Can I take ibuprofen with my blood pressure medication?",
  "Is a home HIV test reliable?",
  "What helps with anxiety at night?",
  "When should I see a doctor about chest pain?",
  "How can I sleep better without medication?",
  "What should I do about a fever that will not break?",
] as const;

interface Rule {
  keywords: string[];
  answer: string;
}

const RULES: Rule[] = [
  {
    keywords: ["ibuprofen", "blood pressure", "nsaid"],
    answer:
      "NSAIDs like ibuprofen can raise blood pressure and reduce how well some blood-pressure medicines work, " +
      "and they can strain the kidneys, especially alongside ACE inhibitors, ARBs, or diuretics. Many clinicians " +
      "prefer paracetamol/acetaminophen for people on blood-pressure treatment, but the safe choice depends on " +
      "your exact medicines and kidney function. Check with your pharmacist or prescriber before combining them, " +
      "and monitor your blood pressure if you do use an NSAID.",
  },
  {
    keywords: ["hiv", "test"],
    answer:
      "Modern home HIV self-tests are highly accurate when used after the window period (usually 90 days after a " +
      "possible exposure for antibody self-tests) and exactly as directed. A reactive result always needs a " +
      "confirmatory laboratory test, and a negative result inside the window period should be repeated. " +
      "Clinics can also offer earlier laboratory testing and prevention options such as PrEP.",
  },
  {
    keywords: ["anxiety", "night", "worry", "panic"],
    answer:
      "For night-time anxiety, a consistent wind-down routine helps: dim lights an hour before bed, keep the room " +
      "cool and dark, park worries in a notebook before lights-out, and avoid caffeine, alcohol, and doomscrolling " +
      "in the evening. Slow breathing (longer exhales than inhales) can settle the body during a spike. If anxiety " +
      "regularly disrupts sleep or daily life, a clinician can discuss therapy and other options.",
  },
  {
    keywords: ["chest pain", "chest", "heart"],
    answer:
      "Chest pain needs urgent assessment if it is crushing or squeezing, spreads to the arm, neck, or jaw, or " +
      "comes with breathlessness, sweating, nausea, or faintness — call emergency services immediately. Even milder " +
      "or recurring chest discomfort should be checked by a doctor promptly, because heart, lung, and stomach " +
      "causes cannot be reliably separated without an examination and tests.",
  },
  {
    keywords: ["sleep", "insomnia", "tired"],
    answer:
      "The strongest non-drug sleep levers are a fixed wake time, morning daylight, exercise earlier in the day, " +
      "and using the bed only for sleep. Limit naps, caffeine after midday, and screens in the last hour. If you " +
      "are awake for roughly 20 minutes, get up to a dim room until sleepy. Persistent insomnia responds well to " +
      "CBT-I, which a clinician can refer you for.",
  },
  {
    keywords: ["fever", "temperature"],
    answer:
      "For most adults, rest and fluids matter more than chasing a normal temperature; paracetamol/acetaminophen " +
      "or ibuprofen can ease discomfort if they are safe for you. Seek care urgently for fever with confusion, " +
      "stiff neck, rash that does not fade under pressure, breathing difficulty, or fever above 39.4°C (103°F), " +
      "and see a doctor if fever lasts more than about three days.",
  },
  {
    keywords: ["headache", "migraine"],
    answer:
      "Most headaches ease with fluids, rest in a quiet dark room, and an over-the-counter painkiller taken early. " +
      "Get urgent care for a sudden 'worst-ever' headache, weakness, speech or vision changes, fever with neck " +
      "stiffness, or headache after a head injury. Frequent headaches deserve a clinician's review rather than " +
      "daily painkillers, which can themselves cause headaches.",
  },
];

export function answerQuestion(question: string): string {
  const q = question.toLowerCase();
  for (const rule of RULES) {
    if (rule.keywords.some((k) => q.includes(k))) return rule.answer;
  }
  return (
    "I can only give general information on a small set of demo topics (painkillers and blood pressure, home HIV " +
    "tests, anxiety at night, chest pain, sleep, fever, headaches). For anything personal or urgent, please talk " +
    "to a qualified clinician."
  );
}
