const agenda = [
  {
    time: "~1 мин",
    title: "Мәселе",
    text: "Кімге арналғанын және ортақ vault пайдаланушының қандай мәселесін шешетінін айтыңыз.",
  },
  {
    time: "~1 мин",
    title: "Шешім",
    text: "Vault қалай жұмыс істейтінін қысқа түсіндіріңіз: актив PDA-ға түседі, салымшы үлесіне сай share алады. Блокчейн әр аударым мен үлесті ашық тексеруге мүмкіндік береді.",
  },
  {
    time: "~3 мин",
    title: "Live demo",
    text: "Wallet қосу → тест токен жасау → vault құру → депозит жасау → share мен PDA-ларды көрсету → share жағып, активті шығару.",
  },
  {
    time: "~1 мин",
    title: "Қалай құрылған",
    text: "VaultState, share mint және UserPosition байланысын көрсетіп, депозит/шығару транзакциясын Explorer-де ашыңыз.",
  },
  {
    time: "~30 сек",
    title: "Келесі қадам",
    text: "Raydium интеграциясын аяқтау жоспарын айтыңыз: swap, CLMM позициясы, fee жинау және жабу.",
  },
];

const questions = [
  {
    question: "Share-токен неге салынған сомадан аз болуы мүмкін?",
    answer: "Share бағасы vault активтері мен айналымдағы share санына байланысты. Бір share-ге бірнеше актив сәйкес келсе, бірдей депозитке share азырақ беріледі. Есеп бүтін токен бірліктеріне дөңгелектеледі; бұл demo-да yield немесе комиссия кірісі іске қосылмаған.",
  },
  {
    question: "Vault-тағы қаражатты кім басқарады?",
    answer: "Token account-тың authority-і — Vault PDA. Әкімші vault-ты бастапқыда құрады, бірақ токендерді өз бетінше аудара алмайды. Шығару бағдарламадағы тексерілген нұсқаумен, share жағып орындалады.",
  },
  {
    question: "Неге транзакцияға минимум нәтиже беріледі?",
    answer: "Quote алынғаннан кейін vault күйі өзгеруі мүмкін. minimum_out slippage-ті шектейді: нәтиже көрсетілген минимумнан аз болса, транзакция толық қайтарылады.",
  },
  {
    question: "Vault қазір неден табыс табады?",
    answer: "Қазіргі нұсқада vault fee немесе yield таппайды: Raydium swap және CLMM әлі қосылмаған. Бұл — ашық айтылатын шектеу; комиссия моделі тек интеграция мен тесттерден кейін жоспарланады.",
  },
];

const resources = [
  { label: "Solana Docs", href: "https://solana.com/docs" },
  { label: "Anchor Docs", href: "https://www.anchor-lang.com/docs" },
  { label: "Raydium Docs", href: "https://docs.raydium.io/" },
  { label: "Raydium CPI example", href: "https://github.com/raydium-io/raydium-cpi-example" },
  { label: "Raydium SDK V2 demo", href: "https://github.com/raydium-io/raydium-sdk-V2-demo" },
  { label: "Superteam Learn", href: "https://superteam.kz/en/learn" },
];

export default function DemoDay() {
  return (
    <section className="demo-day-section" id="demo-day" aria-labelledby="demo-day-title">
      <header className="demo-day-header">
        <div>
          <span className="eyebrow">15 — РУБЕЖДІК БАҚЫЛАУ 2</span>
          <h2 id="demo-day-title">Solana Demo Day</h2>
          <p>5–7 минуттық жария таныстырылым. Слайд емес — жұмыс істеп тұрған өнім және нақты demo.</p>
        </div>
        <span className="demo-day-duration">5–7 МИН · LIVE</span>
      </header>

      <div className="demo-agenda" aria-label="Demo Day сөйлеу құрылымы">
        {agenda.map((item, index) => (
          <article className="demo-agenda-item" key={item.title}>
            <div className="demo-agenda-meta"><span>{String(index + 1).padStart(2, "0")}</span><small>{item.time}</small></div>
            <h3>{item.title}</h3>
            <p>{item.text}</p>
          </article>
        ))}
      </div>

      <div className="demo-prep-grid">
        <article className="demo-card">
          <span className="eyebrow">LIVE DEMO · ОСЫ НҰСҚАДА</span>
          <h3>Қорғауда көрсетілетін ағын</h3>
          <ol className="demo-steps">
            <li><span>01</span><div><strong>Localnet-ті тексеріңіз</strong><p>Валидатор мен сайтты іске қосып, әмиянды қосыңыз.</p></div></li>
            <li><span>02</span><div><strong>Демо актив пен vault жасаңыз</strong><p>Тест SOL алыңыз, тест SPL токенін жасап, әкімші ретінде vault ашыңыз.</p></div></li>
            <li><span>03</span><div><strong>Депозит пен share-ді көрсетіңіз</strong><p>Салымнан кейін vault активін, share балансын және PDA мекенжайларын салыстырыңыз.</p></div></li>
            <li><span>04</span><div><strong>Шығарып, Explorer-де дәлелдеңіз</strong><p>Share жағып активті қайтарыңыз; on-chain транзакция мен аккаунттарды ашыңыз.</p></div></li>
          </ol>
          <p className="demo-scope-note"><strong>Маңызды:</strong> swap, CLMM позициясын ашу, fee жинау және жабу бұл нұсқада жоқ. Оларды жұмыс істейтін demo ретінде көрсетпей, келесі қадам деп таныстырыңыз.</p>
        </article>

        <article className="demo-card">
          <span className="eyebrow">ҚОРҒАУҒА ДАЙЫНДЫҚ</span>
          <h3>Шығар алдында тексеріңіз</h3>
          <ul className="demo-checklist">
            <li><label><input type="checkbox" /> Демо ағынын алдын ала кемінде екі рет толық қайталау</label></li>
            <li><label><input type="checkbox" /> Localnet әмиянына тест SOL және SPL токен дайындау</label></li>
            <li><label><input type="checkbox" /> Желі істемей қалса көрсетуге видео жазып қою</label></li>
            <li><label><input type="checkbox" /> Сөйлеуші мен интерфейсті басқаратын адамды бөлу</label></li>
            <li><label><input type="checkbox" /> Explorer сілтемелері мен localnet күйін алдын ала тексеру</label></li>
          </ul>
          <div className="demo-next">
            <strong>16-апта · Жеке қорғау</strong>
            <p>Әр қатысушы өз бөлігін, кодын және шешімдерін түсіндіріп, жеке үлесі туралы сұрақтарға жауап береді.</p>
          </div>
        </article>
      </div>

      <section className="demo-qa" aria-labelledby="demo-qa-title">
        <div className="demo-subheading">
          <div><span className="eyebrow">ҚАЗЫЛАРДЫҢ СҰРАҚТАРЫ</span><h3 id="demo-qa-title">Қысқа әрі нақты жауап беріңіз</h3></div>
          <span>Q&A</span>
        </div>
        <div className="demo-qa-grid">
          {questions.map((item) => (
            <details className="demo-answer" key={item.question}>
              <summary>{item.question}<span aria-hidden="true">+</span></summary>
              <p>{item.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <div className="demo-resources">
        <div><span className="eyebrow">ӘРІ ҚАРАЙ ҮЙРЕНУ</span><h3>Пайдалы сілтемелер</h3></div>
        <div className="demo-resource-links">
          {resources.map((resource) => (
            <a href={resource.href} key={resource.label} target="_blank" rel="noreferrer">{resource.label}<span>↗</span></a>
          ))}
        </div>
      </div>
    </section>
  );
}
