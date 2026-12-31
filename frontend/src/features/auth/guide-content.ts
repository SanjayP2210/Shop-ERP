/** The instructions of the sign-in page, in the languages of the user guide. */
export const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "gu", label: "ગુજરાતી" },
] as const;

export type Language = (typeof LANGUAGES)[number]["code"];

export const guideFile = (language: Language) => `/guides/shopledgix-user-guide-${language}.pdf`;

interface Content {
  heading: string;
  guide: string;
  help: string;
  pause: string;
  play: string;
  /** In the order of the journey of the goods, from buying them to the reports. */
  steps: readonly { title: string; text: string }[];
}

export const CONTENT: Record<Language, Content> = {
  en: {
    heading: "From supplier to report",
    guide: "User guide (PDF)",
    help: "Need help?",
    pause: "Pause animation",
    play: "Play animation",
    steps: [
      { title: "Buy", text: "Purchase bill" },
      { title: "Stock", text: "Batch and expiry" },
      { title: "Sell", text: "Counter or bill" },
      { title: "Collect", text: "Receipts" },
      { title: "Review", text: "Reports" },
    ],
  },
  gu: {
    heading: "સપ્લાયરથી રિપોર્ટ સુધી",
    guide: "માર્ગદર્શિકા (PDF)",
    help: "મદદ જોઈએ છે?",
    pause: "એનિમેશન રોકો",
    play: "એનિમેશન ચલાવો",
    steps: [
      { title: "ખરીદી", text: "ખરીદી બિલ" },
      { title: "સ્ટોક", text: "બેચ અને એક્સપાયરી" },
      { title: "વેચાણ", text: "કાઉન્ટર અથવા બિલ" },
      { title: "ઉઘરાણી", text: "મળેલી રકમ" },
      { title: "સમીક્ષા", text: "રિપોર્ટ" },
    ],
  },
};
