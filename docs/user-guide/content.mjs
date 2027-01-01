/**
 * The text of the user guide. Each entry is [English, Gujarati]. Names of menus and buttons stay in English, as on the
 * screen, and are written between ** so that they stand out. build.mjs makes the PDFs.
 */
export const title = ["ShopLedgix — User Guide", "ShopLedgix — વપરાશકર્તા માર્ગદર્શિકા"];
export const subtitle = [
  "From the first sign-in to the reports: every step of the daily work.",
  "પહેલા સાઇન ઇનથી રિપોર્ટ સુધી: રોજના કામનું દરેક પગલું.",
];
export const contents = ["Contents", "અનુક્રમણિકા"];
export const note = [
  "The pictures show a made-up business. What you see depends on your role, so some menus or buttons may be missing.",
  "ચિત્રોમાં કાલ્પનિક વ્યવસાય બતાવ્યો છે. તમને શું દેખાશે તે તમારા રોલ પર આધારિત છે, એટલે કેટલાક મેનૂ કે બટન ન પણ દેખાય.",
];
export const flowTitle = ["The whole flow", "આખો ફ્લો"];
export const flow = [
  ["Set up", "ગોઠવણ"],
  ["Purchase Bill", "ખરીદી બિલ"],
  ["Stock", "સ્ટોક"],
  ["Sale", "વેચાણ"],
  ["Receipts and payments", "રકમ લેવી અને ચૂકવવી"],
  ["Reports", "રિપોર્ટ"],
];

export const sections = [
  {
    title: ["Sign in and find your way", "સાઇન ઇન અને સ્ક્રીનની ઓળખ"],
    image: "login",
    steps: [
      [
        "The buttons on the sign-in page change the language of its instructions and switch between light and dark.",
        "સાઇન ઇન પેજના બટનથી સૂચનાની ભાષા અને લાઇટ કે ડાર્ક થીમ બદલી શકાય છે.",
      ],
      [
        "Enter your email address or mobile number and your password, then press **Sign in**.",
        "તમારું ઇમેઇલ અથવા મોબાઇલ નંબર અને પાસવર્ડ લખી **Sign in** દબાવો.",
      ],
      [
        "If you work for more than one business, choose one. **Switch business** in the menu of your name changes it later.",
        "એકથી વધુ વ્યવસાય હોય તો એક પસંદ કરો. પછીથી બદલવા માટે તમારા નામના મેનૂમાં **Switch business** છે.",
      ],
      [
        "The menu is on the left, in groups that open. **New** and the search at the top take you straight to a task.",
        "મેનૂ ડાબી બાજુ છે અને તેના વિભાગ ખૂલે છે. ઉપરના **New** બટન અને શોધથી સીધા કામ પર જઈ શકાય છે.",
      ],
      [
        "**Sign out** is in the menu of your name, at the top right. Use it on a shared computer.",
        "ઉપર જમણી બાજુ તમારા નામના મેનૂમાં **Sign out** છે. બીજા પણ વાપરતા હોય તેવા કમ્પ્યુટર પર અવશ્ય વાપરો.",
      ],
    ],
  },
  {
    title: ["Dashboard", "ડેશબોર્ડ"],
    image: "dashboard",
    steps: [
      [
        "The **Dashboard** shows today's sales and purchases, what debtors owe and what you owe creditors.",
        "**Dashboard** પર આજનું વેચાણ અને ખરીદી, દેવાદાર પાસેથી લેવાની અને લેણદારને આપવાની રકમ દેખાય છે.",
      ],
      [
        "It also lists recent bills, products that are low and stock that expires soon.",
        "તાજેતરના બિલ, ઓછો સ્ટોક ધરાવતી પ્રોડક્ટ અને જલ્દી એક્સપાયર થતો માલ પણ દેખાય છે.",
      ],
    ],
  },
  {
    title: ["Set up the business", "વ્યવસાયની ગોઠવણ"],
    image: "profile",
    steps: [
      [
        "Open **Business setup → Business profile**. Enter the name, address, state, GSTIN and licence numbers. Invoices print them.",
        "**Business setup → Business profile** ખોલો. નામ, સરનામું, રાજ્ય, GSTIN અને લાઇસન્સ નંબર ભરો. ઇન્વોઇસ પર આ જ છપાય છે.",
      ],
      [
        "**Edit bank details** adds the bank account and payment QR code for the invoice.",
        "**Edit bank details** થી ઇન્વોઇસ માટે બેંક ખાતું અને પેમેન્ટ QR કોડ ઉમેરો.",
      ],
      [
        "Check **Business settings** and **Payment methods** before the first bill.",
        "પહેલા બિલ પહેલાં **Business settings** અને **Payment methods** તપાસો.",
      ],
      [
        "Under **Accounting → Opening balances**, enter what each debtor and creditor already owed on the day you start.",
        "શરૂ કરવાના દિવસે દરેક દેવાદાર અને લેણદારની જૂની બાકી રકમ **Accounting → Opening balances** માં નોંધો.",
      ],
    ],
  },
  {
    title: ["Products", "પ્રોડક્ટ"],
    image: "product-new",
    steps: [
      [
        "Add **Categories**, **Brands** and **Units** under **Products & catalogue**. You can also add them while adding a product.",
        "**Products & catalogue** માં **Categories**, **Brands** અને **Units** ઉમેરો. પ્રોડક્ટ ઉમેરતી વખતે પણ ઉમેરી શકાય છે.",
      ],
      [
        "Open **Products & catalogue → Products** and press **Add product**.",
        "**Products & catalogue → Products** ખોલી **Add product** દબાવો.",
      ],
      [
        "Enter the name, code, category, unit, prices and GST rate. Fields with * are required.",
        "નામ, કોડ, કેટેગરી, યુનિટ, ભાવ અને GST દર ભરો. * વાળી વિગત ફરજિયાત છે.",
      ],
      [
        "For goods with batch numbers and expiry dates, tick **Track batches and expiry dates**.",
        "બેચ નંબર અને એક્સપાયરી તારીખવાળા માલ માટે **Track batches and expiry dates** પર ટિક કરો.",
      ],
    ],
  },
  {
    title: ["Debtors and creditors", "દેવાદાર અને લેણદાર"],
    image: "debtors",
    steps: [
      [
        "**Debtors** are those who buy from you. **Creditors** are those you buy from. Each has its own menu, with a **Debtor list** and a **Creditor list**.",
        "**Debtors** એટલે તમારી પાસેથી ખરીદનાર. **Creditors** એટલે તમે જેમની પાસેથી ખરીદો. બંનેના પોતાના મેનૂમાં **Debtor list** અને **Creditor list** છે.",
      ],
      [
        "Press **Create debtor** or **Create creditor**. Only the name is required; a GSTIN and state decide the GST on bills.",
        "**Create debtor** અથવા **Create creditor** દબાવો. માત્ર નામ ફરજિયાત છે; GSTIN અને રાજ્ય પરથી બિલનો GST નક્કી થાય છે.",
      ],
    ],
  },
  {
    title: ["Buy goods: Purchase Bill", "માલ ખરીદી: ખરીદી બિલ"],
    image: "purchase-new",
    steps: [
      [
        "Open **Purchases → Purchase bills** and press **New purchase bill**.",
        "**Purchases → Purchase bills** ખોલી **New purchase bill** દબાવો.",
      ],
      [
        "Choose the creditor. If they are not in the list, press **New creditor** below it. Enter their invoice number and the dates.",
        "લેણદાર પસંદ કરો. જો તે યાદીમાં ન હોય, તો યાદીની નીચે **New creditor** દબાવો. તેમનો ઇન્વોઇસ નંબર અને તારીખો લખો.",
      ],
      [
        "Add each product with its quantity and price without GST, and the batch and expiry date where asked.",
        "દરેક પ્રોડક્ટ જથ્થા અને GST વગરના ભાવ સાથે ઉમેરો; જ્યાં પૂછે ત્યાં બેચ અને એક્સપાયરી લખો.",
      ],
      [
        "Press **Save as draft**, check the bill, then press **Confirm**. Only now does the stock go up.",
        "**Save as draft** દબાવો, બિલ તપાસો, પછી **Confirm** દબાવો. સ્ટોક ત્યારે જ વધે છે.",
      ],
    ],
  },
  {
    title: ["Correct or return a purchase", "ખરીદી સુધારવી અથવા માલ પરત કરવો"],
    image: "purchase-done",
    steps: [
      [
        "**Edit bill** corrects a confirmed bill within 30 days of entering it. Write the reason. The history keeps both versions.",
        "**Edit bill** થી કન્ફર્મ બિલ દાખલ કર્યાના 30 દિવસ સુધી સુધારી શકાય છે. કારણ લખો. જૂનું અને નવું બંને ઇતિહાસમાં રહે છે.",
      ],
      [
        "A bill with a return cannot be corrected. Release any allocated payment before correcting.",
        "પરત થયેલા માલવાળું બિલ સુધારી શકાતું નથી. ફાળવેલી ચુકવણી હોય તો પહેલાં તેને છૂટી કરો.",
      ],
      [
        "**Return goods** sends goods back to the creditor. Save the return and confirm it.",
        "**Return goods** થી લેણદારને માલ પરત કરો. પરત સાચવીને કન્ફર્મ કરો.",
      ],
    ],
  },
  {
    title: ["Watch the stock", "સ્ટોક પર નજર"],
    image: "stock",
    steps: [
      [
        "**Inventory → Available stock** lists what is available of every product.",
        "**Inventory → Available stock** માં દરેક પ્રોડક્ટનો ઉપલબ્ધ જથ્થો દેખાય છે.",
      ],
      [
        "**Batches and expiry** shows batches by expiry date. **Low stock** shows products at or below their minimum level.",
        "**Batches and expiry** માં એક્સપાયરી તારીખ પ્રમાણે બેચ દેખાય છે. **Low stock** માં લઘુત્તમ સ્તર કે તેથી ઓછી પ્રોડક્ટ દેખાય છે.",
      ],
      [
        "**Stock history** shows every change: what, when and why.",
        "**Stock history** માં દરેક ફેરફાર દેખાય છે: શું, ક્યારે અને શા માટે.",
      ],
    ],
  },
  {
    title: ["Correct the stock", "સ્ટોક સુધારવો"],
    image: "adjustment-new",
    steps: [
      [
        "When the shelf differs from the screen, open **Inventory → Stock adjustments** and start a new adjustment.",
        "દુકાનનો માલ અને સ્ક્રીન અલગ હોય તો **Inventory → Stock adjustments** ખોલી નવું એડજસ્ટમેન્ટ શરૂ કરો.",
      ],
      ["Choose the product, enter the counted quantity and the reason.", "પ્રોડક્ટ પસંદ કરો, ગણેલો જથ્થો અને કારણ લખો."],
      [
        "**Save as draft** and confirm. The old quantity is not overwritten; the change is recorded.",
        "**Save as draft** કરી કન્ફર્મ કરો. જૂનો જથ્થો ભૂંસાતો નથી; ફેરફાર નોંધાય છે.",
      ],
    ],
  },
  {
    title: ["Sell at the counter", "કાઉન્ટર પર વેચાણ"],
    image: "counter",
    steps: [
      ["Open **Sales → Counter sale**.", "**Sales → Counter sale** ખોલો."],
      [
        "For a new customer enter the name, mobile number and address. For a known one press **Existing debtor**.",
        "નવા ગ્રાહક માટે નામ, મોબાઇલ નંબર અને સરનામું લખો. જૂના ગ્રાહક માટે **Existing debtor** દબાવો.",
      ],
      ["Add the products. Press Enter in a line to add the next one.", "પ્રોડક્ટ ઉમેરો. આગળની ઉમેરવા લાઇનમાં Enter દબાવો."],
      [
        "Press **Save as draft**, check it and press **Confirm**. Then print the invoice.",
        "**Save as draft** દબાવો, તપાસીને **Confirm** કરો. પછી ઇન્વોઇસ પ્રિન્ટ કરો.",
      ],
    ],
  },
  {
    title: ["Sales bills", "વેચાણ બિલ"],
    image: "sale-draft",
    steps: [
      [
        "For a debtor's order open **Sales → Sales bills**, press **New sales bill**, choose the debtor and add products.",
        "દેવાદારના ઓર્ડર માટે **Sales → Sales bills** ખોલી **New sales bill** દબાવો, દેવાદાર પસંદ કરી પ્રોડક્ટ ઉમેરો.",
      ],
      [
        "A **draft** changes no stock and nobody owes anything for it. It can be edited or deleted.",
        "**Draft** થી સ્ટોક બદલાતો નથી અને કોઈની બાકી રકમ બનતી નથી. તેને સુધારી કે કાઢી શકાય છે.",
      ],
      [
        "**Confirm** gives the bill its number, takes the goods out of stock and adds to what the debtor owes.",
        "**Confirm** કરતાં બિલને નંબર મળે છે, માલ સ્ટોકમાંથી ઘટે છે અને દેવાદારની બાકી રકમ વધે છે.",
      ],
    ],
  },
  {
    title: ["Invoice, dispatch and returns", "ઇન્વોઇસ, ડિસ્પેચ અને પરત"],
    image: "invoice",
    steps: [
      [
        "On a confirmed bill press **Print invoice**, then **Print**. The print window can also save a PDF.",
        "કન્ફર્મ બિલ પર **Print invoice** અને પછી **Print** દબાવો. પ્રિન્ટ વિન્ડોમાંથી PDF પણ સાચવી શકાય છે.",
      ],
      [
        "**Dispatch goods** records what left the shop, all at once or in parts.",
        "**Dispatch goods** થી દુકાનમાંથી ગયેલો માલ નોંધો, એકસાથે કે ભાગમાં.",
      ],
      [
        "**Return goods** takes goods back. Say whether each can be sold again, save and confirm. It makes a credit note.",
        "**Return goods** થી માલ પરત લો. દરેક વસ્તુ ફરી વેચી શકાય કે નહીં તે જણાવી, સાચવીને કન્ફર્મ કરો. તેની ક્રેડિટ નોટ બને છે.",
      ],
    ],
  },
  {
    title: ["Receive and pay money", "રકમ લેવી અને ચૂકવવી"],
    image: "payments",
    steps: [
      [
        "**Debtors → Debtor receipts** records money from a debtor, **Creditors → Creditor payments** money you pay.",
        "દેવાદાર પાસેથી મળેલી રકમ **Debtors → Debtor receipts** માં, તમે ચૂકવેલી **Creditors → Creditor payments** માં નોંધો.",
      ],
      [
        "Choose the party, amount, date, method and account, and the bills that the money is for. Money for no bill stays as an advance.",
        "પાર્ટી, રકમ, તારીખ, પદ્ધતિ, ખાતું અને કયા બિલ માટે તે પસંદ કરો. બિલ વગરની રકમ એડવાન્સ તરીકે રહે છે.",
      ],
      [
        "A recorded payment is never deleted. To undo a mistake, open it and reverse it with a reason.",
        "નોંધેલી ચુકવણી ક્યારેય કાઢી શકાતી નથી. ભૂલ સુધારવા તેને ખોલી કારણ સાથે રિવર્સ કરો.",
      ],
    ],
  },
  {
    title: ["Expenses, cash and bank", "ખર્ચ, રોકડ અને બેંક"],
    image: "expense-new",
    steps: [
      [
        "Under **Expenses**, record rent, electricity, salary and other spending when it is paid.",
        "ભાડું, વીજળી, પગાર અને અન્ય ખર્ચ ચૂકવો ત્યારે **Expenses** માં નોંધો.",
      ],
      [
        "**Cash & bank** holds your accounts, their statements, transfers between them and adjustments.",
        "**Cash & bank** માં તમારા ખાતા, સ્ટેટમેન્ટ, ખાતા વચ્ચે ટ્રાન્સફર અને એડજસ્ટમેન્ટ છે.",
      ],
    ],
  },
  {
    title: ["Outstanding, ledgers and reports", "બાકી રકમ, લેજર અને રિપોર્ટ"],
    image: "reports",
    steps: [
      [
        "**Debtor outstanding** and **Creditor outstanding** show what is still unpaid.",
        "**Debtor outstanding** અને **Creditor outstanding** માં બાકી રકમ દેખાય છે.",
      ],
      [
        "**Debtor ledger** and **Creditor ledger** show every entry and the balance after it.",
        "**Debtor ledger** અને **Creditor ledger** માં દરેક એન્ટ્રી અને તે પછીનું બેલેન્સ દેખાય છે.",
      ],
      [
        "**Reports → All reports** has sales, purchase, GST, payment, expense and stock value reports.",
        "**Reports → All reports** માં વેચાણ, ખરીદી, GST, પેમેન્ટ, ખર્ચ અને સ્ટોક મૂલ્યના રિપોર્ટ છે.",
      ],
      [
        "Have your accountant check the GST summary before you file a return.",
        "રિટર્ન ભરતા પહેલાં GST સમરી તમારા એકાઉન્ટન્ટ પાસે તપાસાવો.",
      ],
    ],
  },
  {
    title: ["Users and safety", "યુઝર અને સુરક્ષા"],
    image: "members",
    steps: [
      [
        "**Team & permissions → Users and members** shows who can open the business and with which role.",
        "**Team & permissions → Users and members** માં કોણ કયા રોલથી વ્યવસાય ખોલી શકે છે તે દેખાય છે.",
      ],
      [
        "**Add member** adds somebody who already has a ShopLedgix account. Accounts cannot be created on this screen.",
        "**Add member** થી જેમનું ShopLedgix એકાઉન્ટ પહેલેથી છે તેમને ઉમેરો. આ સ્ક્રીન પરથી નવું એકાઉન્ટ બનતું નથી.",
      ],
      ["**Audit log** records who changed what, and when.", "**Audit log** માં કોણે, શું અને ક્યારે બદલ્યું તે નોંધાય છે."],
      [
        "Never share your password. If you forget it, ask the owner of your business.",
        "પાસવર્ડ કોઈને આપશો નહીં. ભૂલી જાઓ તો તમારા વ્યવસાયના માલિકને પૂછો.",
      ],
    ],
  },
];
