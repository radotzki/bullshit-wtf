// The Hebrew search page of the spy game test: /he/imposter-game. Aimed at "משחק המתחזה", "המתחזה" and
// "מי המתחזה" first, "אימפוסטר", "משחק המרגל" and "משחק המתחזה בעברית" second
// (reports/spy-game-spec-2026-11-26.md; what ranks today: reports/imposter-page-serp-2026-11-26.md).
// In the shape of game/seo/pages*.js: export `pages(he)`, one entry, with `twin` pointing at the English page.
//
// Say only what the spy build in the spec does: free, in the phone's browser, no download, no sign-up,
// 3 to 12 players, each on their own phone (not one phone passed round), a secret word for everyone but
// the impostor, who sees only a hint; one-word clues aloud in an order the phones show; a timer to talk;
// a vote on the phones; a caught impostor gets one guess at the word; a new impostor and word each round;
// one impostor a round; an optional big screen that never shows the word; a kids' switch with simpler
// words; Rematch at the end. The categories below are the 18 of words-he.json and the example word and hint
// are from it ("שקשוקה", hint "משהו שאוכלים בארוחה"). No points, seconds or round counts, and no tie rule:
// the build sets those. If the build drops a claim, or changes a category, cut or change it here, in the
// body and in `faq` alike (the FAQ answers are in the body word for word).
// Hebrew: "סיבוב" is a whole round (as the game screens say); "סבב רמזים" is only the clue pass, the
// screen's own title for it.
//
// Owner of the build (December): if the create page's switch takes another address than ?mode=spy,
// change `start.href` only. Its picture: /assets/og-spy-he.png.

const body = `
<p><strong>משחק המתחזה בחינם, בעברית, כשכל אחד משחק מהטלפון שלו. בלי הורדה, בלי אפליקציה ובלי הרשמה: פותחים את הדף ומתחילים.</strong></p>
<p>כולם מקבלים בטלפון את אותה מילה סודית. כולם, חוץ מאחד: המתחזה. הוא רואה רק רמז כללי, ומנסה להשתלב בלי שיגלו אותו. כל אחד אומר בקול מילה אחת שקשורה למילה הסודית, מתווכחים, ואז מצביעים בטלפון: מי מכם המתחזה?</p>
<ul>
  <li><strong>שחקנים:</strong> 3 עד 12, כל אחד בטלפון שלו.</li>
  <li><strong>מחיר:</strong> חינם, בלי פרסומות בתוך המשחק.</li>
  <li><strong>מה צריך:</strong> טלפון עם אינטרנט לכל שחקן. מסך גדול אם רוצים, לא חובה.</li>
  <li><strong>מילים:</strong> מאות מילים בעברית, ב-18 נושאים, ומצב ילדים עם מילים קלות יותר.</li>
</ul>
<!--start-->
<h2>איך משחקים במתחזה</h2>
<ol>
  <li><strong>פותחים משחק ומצטרפים.</strong> מי שפותח את המשחק מקבל קוד של ארבע אותיות. כל השאר נכנסים עם הקוד או עם קישור בוואטסאפ, ובוחרים כינוי.</li>
  <li><strong>כל אחד מציץ בטלפון שלו.</strong> לוחצים כדי לראות: רוב השחקנים רואים את המילה הסודית, והמתחזה רואה רק את הרמז, למשל "בעל חיים". אף אחד לא מעביר טלפון מיד ליד, ואף אחד לא רואה את המסך של השני.</li>
  <li><strong>סבב רמזים.</strong> לפי התור שמופיע בטלפונים, כל אחד אומר בקול מילה אחת שקשורה למילה הסודית. לא מדויקת מדי, כדי שהמתחזה לא יבין, ולא רחוקה מדי, כדי שלא יחשדו בכם.</li>
  <li><strong>מתווכחים ומצביעים.</strong> שעון קצר לוויכוח, ואז כל אחד מצביע בטלפון שלו על מי שנראה לו המתחזה.</li>
  <li><strong>החשיפה.</strong> תפסתם את המתחזה? יש לו עוד הזדמנות אחת: לנחש את המילה. אם טעה, הסיבוב שלכם. אם לא תפסתם אותו, או שניחש נכון, הסיבוב שלו. בכל סיבוב יש מתחזה חדש ומילה חדשה.</li>
</ol>
<h2>דוגמה לסיבוב אחד</h2>
<div class="example">
  <p>המילה הסודית היא <strong>שקשוקה</strong>, והמתחזה רואה רק "משהו שאוכלים בארוחה". הרמזים לפי התור: "ביצים", "מחבת", "צלחת", "חריף". מי שאמר "צלחת" נשמע פתאום כללי מדי, וכל האצבעות עליו. אם הוא באמת המתחזה, נשאר לו ניחוש אחד: הוא שמע "ביצים" ו"מחבת", אז אולי יגיד "חביתה" ויפספס. ואם הוא לא המתחזה, המתחזה האמיתי ברח והסיבוב שלו.</p>
</div>
<h2>נושאים ומילים</h2>
<p>המילים יומיומיות ומוכרות לכל שולחן בישראל, משקשוקה ומלאווח ועד מטקות ותחנה מרכזית. הנושאים: אוכל, פירות וירקות, ממתקים ושתייה, חיות, מקומות בעיר, מקצועות, ספורט, חפצים בבית, במטבח, בגדים, תחבורה, טבע ומזג אוויר, בית ספר, חגיגות וחגים, מוזיקה, ים וטיולים, צעצועים ומשחקים, מכשירים. במצב ילדים יש רשימה משלו, עם מילים קלות יותר.</p>
<h2>טיפים לשחקנים ולמתחזה</h2>
<ul>
  <li><strong>כשאתם יודעים את המילה:</strong> תנו רמז שמי שיודע יבין ומי שלא יודע לא יוכל לנחש ממנו. "ביצים" לשקשוקה עדיף על "עגבניות ופלפל".</li>
  <li><strong>כשאתם המתחזה:</strong> הקשיבו לרמזים שלפניכם, ותנו רמז כללי שמתאים לכמה מילים. אל תמהרו להאשים, וגם אל תשתקו מדי.</li>
  <li><strong>בוויכוח:</strong> שאלו את מי שנתן רמז מוזר למה בחר בו. המתחזה צריך להמציא תשובה במקום.</li>
</ul>
<h2>למה לשחק כאן</h2>
<ul>
  <li><strong>כל אחד מהטלפון שלו.</strong> לא מעבירים טלפון אחד סביב השולחן, לא מחכים לתור ולא מסתירים את המסך בידיים. כולם מציצים באותו רגע.</li>
  <li><strong>מסך גדול, אם רוצים.</strong> פותחים את <bdi dir="ltr">bullshit.wtf/he</bdi> בטלוויזיה או במחשב, לוחצים על "מסך" ומקלידים את הקוד. המסך הגדול מראה את התור, ההצבעה והניקוד, ואף פעם לא את המילה הסודית.</li>
  <li><strong>בלי שום הכנה.</strong> אין קלפים להדפיס ואין אפליקציה להוריד. הטלפונים מראים למי התור וסופרים את הקולות והנקודות. בסוף, "משחק חוזר" מתחיל מחדש עם אותה חבורה.</li>
</ul>
<h2>שאלות נפוצות</h2>
<h3>כמה שחקנים צריך?</h3>
<p>לפחות 3, ועד 12 במשחק אחד.</p>
<h3>צריך להוריד אפליקציה או להירשם?</h3>
<p>לא. המשחק רץ בדפדפן של הטלפון, בחינם, ומבקש רק כינוי. צריך חיבור לאינטרנט בכל טלפון.</p>
<h3>אפשר לשחק עם ילדים?</h3>
<p>כן. כל המילים מתאימות לילדים, ובמצב ילדים יש מילים קלות יותר. המילה מופיעה בכתב, אז כל שחקן צריך לדעת לקרוא אותה.</p>
<h3>אפשר לשחק על הטלוויזיה?</h3>
<p>כן, אבל לא חייבים. פותחים את האתר בטלוויזיה או במחשב, לוחצים על "מסך" ומקלידים את הקוד. המילה הסודית לא מופיעה שם אף פעם, רק בטלפונים.</p>
<h3>כמה מתחזים יש?</h3>
<p>מתחזה אחד בכל סיבוב, ובכל סיבוב מתחזה אחר ומילה אחרת.</p>
<h3>מה קורה כשתופסים את המתחזה?</h3>
<p>יש לו ניחוש אחד. אם ניחש את המילה, הסיבוב שלו. אם טעה, הסיבוב של כל השאר.</p>
<h3>מה ההבדל בין המתחזה לבין משחק המרגל?</h3>
<p>זה אותו רעיון בשמות שונים: אחד מהשחקנים לא יודע את הסוד ומנסה לא להיתפס. יש שקוראים לו "מי המתחזה", "המרגל" או "אימפוסטר". כאן הסוד הוא מילה, והמתחזה מקבל רמז אחד כדי שיהיה לו סיכוי.</p>
<p>באתר יש גם את <a href="/he">בולשיט</a>, המשחק שבו כל אחד ממציא תשובה לעובדה מוזרה וכולם מחפשים את האמת. אפשר לשחק בשניהם באותו ערב, עם אותה חבורה.</p>`;

// For a FAQPage block in the page's JSON-LD, if the build wants one. The kit has no `faq` field today;
// the same questions are in the body above, word for word.
const faq = [
    { q: 'כמה שחקנים צריך?', a: 'לפחות 3, ועד 12 במשחק אחד.' },
    { q: 'צריך להוריד אפליקציה או להירשם?', a: 'לא. המשחק רץ בדפדפן של הטלפון, בחינם, ומבקש רק כינוי. צריך חיבור לאינטרנט בכל טלפון.' },
    { q: 'אפשר לשחק עם ילדים?', a: 'כן. כל המילים מתאימות לילדים, ובמצב ילדים יש מילים קלות יותר. המילה מופיעה בכתב, אז כל שחקן צריך לדעת לקרוא אותה.' },
    { q: 'אפשר לשחק על הטלוויזיה?', a: 'כן, אבל לא חייבים. פותחים את האתר בטלוויזיה או במחשב, לוחצים על "מסך" ומקלידים את הקוד. המילה הסודית לא מופיעה שם אף פעם, רק בטלפונים.' },
    { q: 'כמה מתחזים יש?', a: 'מתחזה אחד בכל סיבוב, ובכל סיבוב מתחזה אחר ומילה אחרת.' },
    { q: 'מה קורה כשתופסים את המתחזה?', a: 'יש לו ניחוש אחד. אם ניחש את המילה, הסיבוב שלו. אם טעה, הסיבוב של כל השאר.' },
    { q: 'מה ההבדל בין המתחזה לבין משחק המרגל?', a: 'זה אותו רעיון בשמות שונים: אחד מהשחקנים לא יודע את הסוד ומנסה לא להיתפס. יש שקוראים לו "מי המתחזה", "המרגל" או "אימפוסטר". כאן הסוד הוא מילה, והמתחזה מקבל רמז אחד כדי שיהיה לו סיכוי.' },
];

// What the page is about, for its structured data (the kit's `about`, as pages-card-game.js uses it):
// the imposter game itself, not the bluffing game the kit names by default, and its own 3 to 12 players.
const about = {
    '@type': 'VideoGame',
    name: 'המתחזה',
    alternateName: ['מי המתחזה', 'משחק המתחזה', 'אימפוסטר', 'Imposter'],
    inLanguage: 'he',
    url: 'https://bullshit.wtf/he/imposter-game',
    genre: ['Party game', 'Social deduction', 'Word game'],
    gamePlatform: 'Web browser',
    playMode: 'MultiPlayer',
    numberOfPlayers: { '@type': 'QuantitativeValue', minValue: 3, maxValue: 12 },
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'ILS' },
};

module.exports = {
    body,
    faq,
    about,
    pages: (he) => [
        {
            path: '/he/imposter-game', twin: '/imposter-game', site: he, tag: 'seo-he-spy',
            start: { href: '/create-game?lang=he&mode=spy', label: 'פותחים משחק מתחזה בחינם' },
            image: '/assets/og-spy-he.png',
            title: 'משחק המתחזה: מי המתחזה? חינם, כל אחד מהטלפון שלו | בולשיט',
            description: 'משחק המתחזה (אימפוסטר) בעברית ובחינם: כולם מקבלים מילה סודית חוץ מאחד, כל אחד אומר רמז, ומצביעים מי המתחזה. 3 עד 12 שחקנים, כל אחד מהטלפון שלו, בלי הורדה.',
            h1: 'משחק המתחזה: מי מכם לא יודע את המילה?',
            about,
            body,
            faq,
        },
    ],
};
