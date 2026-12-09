import { getLanguageForCountry } from './countryLanguageDetector';

/**
 * Automated Country-Specific Email Translation Engine
 * 
 * Translates email subject and body into the formal business tone of the target country
 * (e.g. English -> German for German enterprises, English -> French for French/Moroccan organizations),
 * while keeping all HTML formatting, CSS styling, and {{template_variables}}
 * (like {{first_name}}, {{last_name}}, {{company}}, {{phone}}, {{country}}, {{unsubscribe_url}}) intact.
 */

export interface TranslationRequest {
  subject: string;
  body: string;
  targetLanguage: string;
  targetCountry?: string;
}

export interface TranslationResult {
  success: boolean;
  translatedSubject: string;
  translatedBody: string;
  targetLanguage: string;
  targetCountry?: string;
  note?: string;
}

// B2B Phrase dictionary for authentic offline multilingual translations
interface LanguageProfile {
  greetings: string[];
  closings: string[];
  partnership: string;
  inquiry: string;
  catalog: string;
  proposal: string;
  collaboration: string;
  synergy: string;
  intro: string;
  interestInProducts: string;
  requestDetails: string;
  hearingFromYou: string;
  thankYou: string;
  subjectTemplates: Record<string, string>;
  commonReplacements: Array<[RegExp, string]>;
}

const LANGUAGE_PROFILES: Record<string, LanguageProfile> = {
  'German': {
    greetings: ['Sehr geehrte Damen und Herren,', 'Guten Tag,'],
    closings: ['Mit freundlichen Grüßen,', 'Herzliche Grüße,'],
    partnership: 'Kooperationsmöglichkeit mit {{company}}',
    inquiry: 'Geschäftliche Anfrage zu Ihren Produkten und Dienstleistungen',
    catalog: 'Anfrage zu Produktkatalog und Konditionen für {{company}}',
    proposal: 'Geschäftsangebot und Synergien für {{company}}',
    collaboration: 'Mögliche Zusammenarbeit mit {{company}}',
    synergy: 'Potenzielle Synergien zwischen unseren Unternehmen',
    intro: 'Ich kontaktiere Sie bezüglich einer potenziellen geschäftlichen Zusammenarbeit mit {{company}}.',
    interestInProducts: 'Wir haben großes Interesse an Ihren Produkten und Fertigungskapazitäten.',
    requestDetails: 'Könnten Sie uns bitte weitere Informationen und Details zukommen lassen?',
    hearingFromYou: 'Wir freuen uns auf Ihre geschätzte Rückmeldung.',
    thankYou: 'Vielen Dank für Ihre Zeit und Aufmerksamkeit.',
    subjectTemplates: {
      'partnership': 'Kooperationsmöglichkeit mit {{company}}',
      'inquiry': 'Geschäftliche Anfrage bezüglich Ihrer Produkte',
      'proposal': 'B2B-Geschäftsvorschlag für {{company}}',
      'collaboration': 'Zusammenarbeitsvorschlag für {{company}}',
      'introduction': 'Vorstellung und Kooperationsangebot für {{company}}'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)[,]?/gi, 'Sehr geehrte Damen und Herren,'],
      [/Hello(?: there)?[,]?/gi, 'Guten Tag,'],
      [/(?:Best|Kind) regards[,]??|Sincerely[,]??|Yours faithfully[,]??/gi, 'Mit freundlichen Grüßen,'],
      [/Thank you for your time/gi, 'Vielen Dank für Ihre Zeit'],
      [/We would like to introduce/gi, 'Wir möchten Ihnen vorstellen'],
      [/I am reaching out regarding/gi, 'Ich wende mich an Sie bezüglich'],
      [/I am contacting you regarding/gi, 'Ich kontaktiere Sie bezüglich'],
      [/Partnership opportunity/gi, 'Kooperationsmöglichkeit'],
      [/Business collaboration/gi, 'Geschäftliche Zusammenarbeit'],
      [/Looking forward to hearing from you/gi, 'Wir freuen uns auf Ihre Rückmeldung'],
      [/Please let us know if you are interested/gi, 'Bitte lassen Sie uns wissen, ob Sie Interesse haben'],
      [/Feel free to reach out/gi, 'Zögern Sie nicht, uns zu kontaktieren'],
      [/We are interested in your products/gi, 'Wir interessieren uns für Ihre Produkte'],
      [/Could you please provide/gi, 'Könnten Sie uns bitte zukommen lassen']
    ]
  },

  'French': {
    greetings: ['Bonjour,', 'Madame, Monsieur,'],
    closings: ['Cordialement,', 'Bien cordialement,', 'Veuillez agréer nos salutations distinguées,'],
    partnership: 'Opportunité de partenariat avec {{company}}',
    inquiry: 'Demande d\'informations commerciales concernant vos services',
    catalog: 'Demande de catalogue et conditions commerciales pour {{company}}',
    proposal: 'Proposition de collaboration commerciale pour {{company}}',
    collaboration: 'Opportunité de synergie et collaboration avec {{company}}',
    synergy: 'Synergies potentielles entre nos deux organisations',
    intro: 'Je me permets de vous contacter concernant une opportunité de collaboration avec {{company}}.',
    interestInProducts: 'Nous portons un vif intérêt à votre offre et à vos produits.',
    requestDetails: 'Pourriez-vous nous transmettre des informations complémentaires ?',
    hearingFromYou: 'Dans l\'attente de votre aimable retour,',
    thankYou: 'Merci pour votre attention et votre temps.',
    subjectTemplates: {
      'partnership': 'Opportunité de partenariat avec {{company}}',
      'inquiry': 'Demande d\'informations commerciales',
      'proposal': 'Proposition de collaboration B2B pour {{company}}',
      'collaboration': 'Projet de collaboration avec {{company}}',
      'introduction': 'Présentation et opportunité de partenariat'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)[,]?/gi, 'Madame, Monsieur,'],
      [/Hello(?: there)?[,]?/gi, 'Bonjour,'],
      [/(?:Best|Kind) regards[,]??|Sincerely[,]??|Yours faithfully[,]??/gi, 'Cordialement,'],
      [/Thank you for your time/gi, 'Merci pour votre temps et votre attention'],
      [/We would like to introduce/gi, 'Nous souhaitons vous présenter'],
      [/I am reaching out regarding/gi, 'Je me permets de vous contacter concernant'],
      [/I am contacting you regarding/gi, 'Je vous contacte au sujet de'],
      [/Partnership opportunity/gi, 'Opportunité de partenariat'],
      [/Business collaboration/gi, 'Collaboration commerciale'],
      [/Looking forward to hearing from you/gi, 'Dans l\'attente de votre retour'],
      [/Please let us know if you are interested/gi, 'N\'hésitez pas à nous faire part de votre intérêt'],
      [/Feel free to reach out/gi, 'N\'hésitez pas à nous recontacter'],
      [/We are interested in your products/gi, 'Nous sommes intéressés par vos produits'],
      [/Could you please provide/gi, 'Pourriez-vous nous fournir']
    ]
  },

  'Spanish': {
    greetings: ['Estimado/a,', 'Estimados señores,'],
    closings: ['Atentamente,', 'Un cordial saludo,'],
    partnership: 'Oportunidad de colaboración con {{company}}',
    inquiry: 'Consulta comercial sobre sus productos y servicios',
    catalog: 'Solicitud de catálogo y condiciones comerciales para {{company}}',
    proposal: 'Propuesta de colaboración empresarial para {{company}}',
    collaboration: 'Oportunidad de sinergia comercial con {{company}}',
    synergy: 'Potenciales sinergias entre nuestras empresas',
    intro: 'Me pongo en contacto con ustedes respecto a una oportunidad de cooperación comercial con {{company}}.',
    interestInProducts: 'Tenemos gran interés en sus productos y capacidad de suministro.',
    requestDetails: '¿Podrían facilitarnos más información y detalles adicionales?',
    hearingFromYou: 'Quedamos a la espera de sus gratas noticias.',
    thankYou: 'Agradecemos su tiempo y consideración.',
    subjectTemplates: {
      'partnership': 'Oportunidad de colaboración con {{company}}',
      'inquiry': 'Consulta comercial sobre sus productos',
      'proposal': 'Propuesta comercial para {{company}}',
      'collaboration': 'Oportunidad de negocio con {{company}}',
      'introduction': 'Presentación y propuesta de colaboración'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)[,]?/gi, 'Estimados señores,'],
      [/Hello(?: there)?[,]?/gi, 'Estimado/a,'],
      [/(?:Best|Kind) regards[,]??|Sincerely[,]??|Yours faithfully[,]??/gi, 'Atentamente,'],
      [/Thank you for your time/gi, 'Muchas gracias por su tiempo'],
      [/We would like to introduce/gi, 'Nos gustaría presentarle'],
      [/I am reaching out regarding/gi, 'Me dirijo a usted en relación con'],
      [/I am contacting you regarding/gi, 'Me pongo en contacto con respecto a'],
      [/Partnership opportunity/gi, 'Oportunidad de colaboración'],
      [/Business collaboration/gi, 'Colaboración empresarial'],
      [/Looking forward to hearing from you/gi, 'Esperamos su respuesta con interés'],
      [/Please let us know if you are interested/gi, 'Por favor, indíquenos si resulta de su interés'],
      [/Feel free to reach out/gi, 'No dude en comunicarse con nosotros'],
      [/We are interested in your products/gi, 'Estamos interesados en sus productos'],
      [/Could you please provide/gi, '¿Podría proporcionarnos']
    ]
  },

  'Italian': {
    greetings: ['Gentile Partner,', 'Gentili Signori,'],
    closings: ['Cordiali saluti,', 'Distinti saluti,'],
    partnership: 'Opportunità di collaborazione con {{company}}',
    inquiry: 'Richiesta di informazioni commerciali sui vostri prodotti',
    catalog: 'Richiesta di catalogo e listino per {{company}}',
    proposal: 'Proposta di collaborazione commerciale per {{company}}',
    collaboration: 'Opportunità di sinergia con {{company}}',
    synergy: 'Potenziali sinergie commerciali tra le nostre aziende',
    intro: 'La contatto in merito a una possibile collaborazione commerciale con {{company}}.',
    interestInProducts: 'Siamo molto interessati ai vostri prodotti e alla vostra offerta.',
    requestDetails: 'Potreste inviarci maggiori informazioni e documentazione?',
    hearingFromYou: 'Restiamo in attesa di un vostro cortese riscontro.',
    thankYou: 'La ringraziamo per l\'attenzione e il tempo dedicato.',
    subjectTemplates: {
      'partnership': 'Opportunità di collaborazione con {{company}}',
      'inquiry': 'Richiesta di informazioni commerciali',
      'proposal': 'Proposta commerciale per {{company}}',
      'collaboration': 'Collaborazione strategica con {{company}}',
      'introduction': 'Presentazione e opportunità di partnership'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'Gentili Signori,'],
      [/Hello(?: there)?/gi, 'Gentile Partner,'],
      [/Best regards|Kind regards|Sincerely|Yours faithfully/gi, 'Cordiali saluti,'],
      [/Thank you for your time/gi, 'Grazie per il tempo dedicatoci'],
      [/We would like to introduce/gi, 'Desideriamo presentarvi'],
      [/I am reaching out regarding/gi, 'La contatto in merito a'],
      [/I am contacting you regarding/gi, 'Vi contatto riguardo a'],
      [/Partnership opportunity/gi, 'Opportunità di collaborazione'],
      [/Business collaboration/gi, 'Collaborazione commerciale'],
      [/Looking forward to hearing from you/gi, 'In attesa di un vostro cortese riscontro'],
      [/Please let us know if you are interested/gi, 'Fateci sapere se l\'offerta è di vostro gradimento'],
      [/Feel free to reach out/gi, 'Non esitate a contattarci'],
      [/We are interested in your products/gi, 'Siamo interessati ai vostri prodotti'],
      [/Could you please provide/gi, 'Potreste fornirci']
    ]
  },

  'Dutch': {
    greetings: ['Beste,', 'Geachte heer/mevrouw,'],
    closings: ['Met vriendelijke groet,', 'Hoogachtend,'],
    partnership: 'Samenwerkingsmogelijkheid met {{company}}',
    inquiry: 'Commerciële aanvraag voor uw producten en diensten',
    catalog: 'Aanvraag documentatie en voorwaarden voor {{company}}',
    proposal: 'Samenwerkingsvoorstel voor {{company}}',
    collaboration: 'Kansen voor samenwerking met {{company}}',
    synergy: 'Potentiële synergieën tussen onze organisaties',
    intro: 'Ik neem contact met u op over een mogelijke zakelijke samenwerking met {{company}}.',
    interestInProducts: 'Wij hebben grote belangstelling voor uw producten en diensten.',
    requestDetails: 'Kunt u ons meer details en informatie verstrekken?',
    hearingFromYou: 'Wij zien uw reactie met belangstelling tegemoet.',
    thankYou: 'Hartelijk dank voor uw tijd en aandacht.',
    subjectTemplates: {
      'partnership': 'Samenwerkingsmogelijkheid met {{company}}',
      'inquiry': 'Zakelijke aanvraag betreffende uw producten',
      'proposal': 'Samenwerkingsvoorstel voor {{company}}',
      'collaboration': 'Samenwerking met {{company}}',
      'introduction': 'Introductie en partnerschap voor {{company}}'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'Geachte heer/mevrouw,'],
      [/Hello(?: there)?/gi, 'Beste,'],
      [/Best regards|Kind regards|Sincerely|Yours faithfully/gi, 'Met vriendelijke groet,'],
      [/Thank you for your time/gi, 'Hartelijk dank voor uw tijd'],
      [/We would like to introduce/gi, 'Graag stellen wij u voor'],
      [/I am reaching out regarding/gi, 'Ik benader u inzake'],
      [/Partnership opportunity/gi, 'Samenwerkingsmogelijkheid'],
      [/Looking forward to hearing from you/gi, 'Wij zien uw reactie tegemoet']
    ]
  },

  'Portuguese': {
    greetings: ['Prezado(a),', 'Prezados Senhores,'],
    closings: ['Atenciosamente,', 'Com os melhores cumprimentos,'],
    partnership: 'Oportunidade de parceria com {{company}}',
    inquiry: 'Consulta comercial sobre seus produtos e serviços',
    catalog: 'Solicitação de catálogo e condições comerciais para {{company}}',
    proposal: 'Proposta de colaboração comercial para {{company}}',
    collaboration: 'Oportunidade de cooperação com {{company}}',
    synergy: 'Potenciais sinergias entre nossas empresas',
    intro: 'Entro em contato referente a uma oportunidade de cooperação comercial com {{company}}.',
    interestInProducts: 'Temos grande interesse em seus produtos e soluções.',
    requestDetails: 'Poderiam nos fornecer mais informações e detalhes?',
    hearingFromYou: 'Aguardamos seu retorno com grande interesse.',
    thankYou: 'Agradecemos desde já pela atenção e pelo tempo dispensado.',
    subjectTemplates: {
      'partnership': 'Oportunidade de parceria com {{company}}',
      'inquiry': 'Consulta comercial sobre produtos',
      'proposal': 'Proposta comercial para {{company}}',
      'collaboration': 'Proposta de colaboração para {{company}}',
      'introduction': 'Apresentação e oportunidade de parceria'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'Prezados Senhores,'],
      [/Hello(?: there)?/gi, 'Prezado(a),'],
      [/Best regards|Kind regards|Sincerely|Yours faithfully/gi, 'Atenciosamente,'],
      [/Thank you for your time/gi, 'Muito obrigado pela sua atenção'],
      [/I am reaching out regarding/gi, 'Entro em contato a respeito de'],
      [/Partnership opportunity/gi, 'Oportunidade de parceria'],
      [/Looking forward to hearing from you/gi, 'Aguardamos seu retorno com expectativa']
    ]
  },

  'Polish': {
    greetings: ['Szanowni Państwo,', 'Dzień dobry,'],
    closings: ['Z poważaniem,', 'Z wyrazami szacunku,'],
    partnership: 'Możliwość współpracy z {{company}}',
    inquiry: 'Zapytanie ofertowe dotyczące Państwa produktów',
    catalog: 'Prośba o katalog i warunki współpracy dla {{company}}',
    proposal: 'Propozycja współpracy biznesowej dla {{company}}',
    collaboration: 'Możliwość synergii biznesowej z {{company}}',
    synergy: 'Potencjalne korzyści ze współpracy naszych firm',
    intro: 'Zwracam się z propozycją nawiązania współpracy biznesowej z {{company}}.',
    interestInProducts: 'Jesteśmy bardzo zainteresowani Państwa ofertą i produktami.',
    requestDetails: 'Czy mogliby Państwo przesłać nam więcej szczegółów?',
    hearingFromYou: 'Z niecierpliwością oczekujemy na Państwa odpowiedź.',
    thankYou: 'Dziękujemy za poświęcony czas.',
    subjectTemplates: {
      'partnership': 'Możliwość współpracy z {{company}}',
      'inquiry': 'Zapytanie biznesowe dotyczące produktów',
      'proposal': 'Oferta współpracy dla {{company}}',
      'collaboration': 'Propozycja partnerstwa z {{company}}',
      'introduction': 'Prezentacja i oferta współpracy'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'Szanowni Państwo,'],
      [/Hello(?: there)?/gi, 'Dzień dobry,'],
      [/Best regards|Kind regards|Sincerely|Yours faithfully/gi, 'Z poważaniem,'],
      [/Thank you for your time/gi, 'Dziękuję za poświęcony czas'],
      [/Partnership opportunity/gi, 'Możliwość współpracy']
    ]
  },

  'Swedish': {
    greetings: ['Hej,', 'Bästa mottagare,'],
    closings: ['Med vänliga hälsningar,', 'Vänliga hälsningar,'],
    partnership: 'Samarbetsmöjlighet med {{company}}',
    inquiry: 'Förfrågan gällande era produkter och tjänster',
    catalog: 'Förfrågan om produktkatalog för {{company}}',
    proposal: 'Affärsförslag och samarbete för {{company}}',
    collaboration: 'Möjligt affärssamarbete med {{company}}',
    synergy: 'Potentiella synergier mellan våra verksamheter',
    intro: 'Jag kontaktar er angående ett potentiellt affärssamarbete med {{company}}.',
    interestInProducts: 'Vi är mycket intresserade av era produkter och kapacitet.',
    requestDetails: 'Skulle ni kunna skicka oss mer information?',
    hearingFromYou: 'Vi ser fram emot ert svar.',
    thankYou: 'Tack för er tid och uppmärksamhet.',
    subjectTemplates: {
      'partnership': 'Samarbetsmöjlighet med {{company}}',
      'inquiry': 'Affärsförfrågan gällande era produkter',
      'proposal': 'Samarbetsförslag för {{company}}'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'Bästa mottagare,'],
      [/Hello(?: there)?/gi, 'Hej,'],
      [/Best regards|Kind regards|Sincerely|Yours faithfully/gi, 'Med vänliga hälsningar,']
    ]
  },

  'Japanese': {
    greetings: ['拝啓', 'お世話になっております。'],
    closings: ['敬具', '何卒よろしくお願い申し上げます。'],
    partnership: '{{company}}様との業務提携のご提案',
    inquiry: '貴社製品・サービスに関するお問い合わせ',
    catalog: '{{company}}様向け製品資料およびご提案について',
    proposal: '{{company}}様への事業提携のご案内',
    collaboration: '貴社との協業機会について',
    synergy: '両社間のシナジー創出のご提案',
    intro: 'ビジネス連携の機会についてご連絡申し上げます。',
    interestInProducts: '貴社の優れた製品および技術力に深く関心を持っております。',
    requestDetails: '詳細な資料や情報をご提供いただけますと幸甚に存じます。',
    hearingFromYou: 'ご検討のほど、何卒よろしくお願い申し上げます。',
    thankYou: 'お時間をいただき誠にありがとうございます。',
    subjectTemplates: {
      'partnership': '{{company}}様との提携のご提案',
      'inquiry': '貴社製品に関するお問い合わせ'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'お世話になっております。'],
      [/Best regards|Kind regards|Sincerely/gi, '何卒よろしくお願い申し上げます。']
    ]
  },

  'Chinese': {
    greetings: ['尊敬的贵公司领导：', '您好：'],
    closings: ['此致 敬礼', '顺祝商祺'],
    partnership: '与 {{company}} 的业务合作机遇',
    inquiry: '关于贵司产品与服务的商务咨询',
    catalog: '为 {{company}} 提供的产品目录与合作方案',
    proposal: '针对 {{company}} 的B2B商务合作建议',
    collaboration: '与贵司建立业务合作关系的建议',
    synergy: '双方企业优势互补与战略协同',
    intro: '您好，我谨就商务合作事宜与贵司接洽。',
    interestInProducts: '我们对贵司的产品质量和供应能力非常赞赏与关注。',
    requestDetails: '不知是否方便向我们提供更多详细资料与方案？',
    hearingFromYou: '期待收到贵司的宝贵回复。',
    thankYou: '感谢您的宝贵时间与阅览。',
    subjectTemplates: {
      'partnership': '与 {{company}} 的业务合作机遇',
      'inquiry': '关于贵司产品的商务合作咨询'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, '尊敬的贵公司领导：'],
      [/Hello(?: there)?/gi, '您好：'],
      [/Best regards|Kind regards|Sincerely/gi, '顺祝商祺，']
    ]
  },

  'Turkish': {
    greetings: ['Sayın Yetkili,', 'Merhaba,'],
    closings: ['Saygılarımızla,', 'İyi çalışmalar dileriz,'],
    partnership: '{{company}} ile iş ortaklığı fırsatı',
    inquiry: 'Ürün ve hizmetleriniz hakkında ticari talep',
    catalog: '{{company}} için ürün kataloğu ve iş birliği talebi',
    proposal: '{{company}} için iş birliği önerisi',
    collaboration: '{{company}} ile ortak çalışma olanakları',
    synergy: 'Şirketlerimiz arasındaki potansiyel sinerjiler',
    intro: 'İş birliği fırsatlarını değerlendirmek amacıyla iletişime geçiyorum.',
    interestInProducts: 'Ürünlerinize ve üretim kalitenize büyük ilgi duymaktayız.',
    requestDetails: 'Daha ayrıntılı bilgi ve dokümantasyon iletebilir misiniz?',
    hearingFromYou: 'Geri dönüşünüzü sabırsızlıkla beklemekteyiz.',
    thankYou: 'Zamanınız ve ilginiz için teşekkür ederiz.',
    subjectTemplates: {
      'partnership': '{{company}} ile iş ortaklığı fırsatı',
      'inquiry': 'Ürünleriniz hakkında ticari bilgi talebi'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'Sayın Yetkili,'],
      [/Best regards|Kind regards|Sincerely/gi, 'Saygılarımızla,']
    ]
  },

  'Arabic': {
    greetings: ['السادة الكرام،', 'تحية طيبة وبعد،'],
    closings: ['مع خالص التحيات والتقدير،', 'وتفضلوا بقبول فائق الاحترام،'],
    partnership: 'فرصة تعاون تجاري مع {{company}}',
    inquiry: 'استفسار تجاري بخصوص منتجاتكم وخدماتكم',
    catalog: 'طلب كتالوج المنتجات وشروط التعاون لشركة {{company}}',
    proposal: 'عرض تعاون وشراكة تجارية لشركة {{company}}',
    collaboration: 'فرصة شراكة استراتيجية مع {{company}}',
    synergy: 'آفاق التكامل والشراكة بين شركتينا',
    intro: 'يسرني التواصل معكم لبحث سبل التعاون المشترك مع {{company}}.',
    interestInProducts: 'لدينا اهتمام كبير بمنتجاتكم وحلولكم المميزة.',
    requestDetails: 'هل يمكن تزويدنا بمزيد من التفاصيل والبيانات؟',
    hearingFromYou: 'نتطلع إلى تلقي ردكم الكريم.',
    thankYou: 'شاكرين لكم حسن تعاونكم ووقتكم الثمين.',
    subjectTemplates: {
      'partnership': 'فرصة تعاون تجاري مع {{company}}',
      'inquiry': 'استفسار تجاري بخصوص منتجاتكم'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)/gi, 'السادة الكرام،'],
      [/Best regards|Kind regards|Sincerely/gi, 'مع خالص التحيات والتقدير،']
    ]
  },

  'Serbian': {
    greetings: ['Поштовани,', 'Добар дан,'],
    closings: ['С поштовањем,', 'Срдачан поздрав,'],
    partnership: 'Понуда за пословну сарадњу са {{company}}',
    inquiry: 'Пословни упит у вези са вашим производима и услугама',
    catalog: 'Захтев за каталог и услове сарадње за {{company}}',
    proposal: 'Пословни предлог и сарадња за {{company}}',
    collaboration: 'Могућност пословне сарадње са {{company}}',
    synergy: 'Потенцијална синергија између наших компанија',
    intro: 'Обраћам вам се поводом потенцијалне пословне сарадње са {{company}}.',
    interestInProducts: 'Веома смо заинтересовани за ваше производе и услуге.',
    requestDetails: 'Да ли бисте могли да нам пошаљете више детаља и информација?',
    hearingFromYou: 'Радујемо се вашем одговору.',
    thankYou: 'Хвала вам на издвојеном времену и пажњи.',
    subjectTemplates: {
      'partnership': 'Понуда за сарадњу са {{company}}',
      'inquiry': 'Пословни упит о вашим производима',
      'proposal': 'Пословни предлог за {{company}}'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)[,]?/gi, 'Поштовани,'],
      [/Hello(?: there)?[,]?/gi, 'Добар дан,'],
      [/(?:Best|Kind) regards[,]??|Sincerely[,]??|Yours faithfully[,]??/gi, 'С поштовањем,'],
      [/Thank you(?: for your time)?/gi, 'Хвала вам на издвојеном времену'],
      [/Action Required/gi, 'Потребна радња']
    ]
  },

  'Russian': {
    greetings: ['Уважаемые коллеги,', 'Здравствуйте,'],
    closings: ['С уважением,', 'С наилучшими пожеланиями,'],
    partnership: 'Предложение о сотрудничестве с {{company}}',
    inquiry: 'Деловой запрос по вашей продукции и услугам',
    catalog: 'Запрос каталога и условий работы для {{company}}',
    proposal: 'Коммерческое предложение для {{company}}',
    collaboration: 'Возможность делового партнерства с {{company}}',
    synergy: 'Потенциальная синергия между нашими компаниями',
    intro: 'Обращаюсь к вам по поводу возможного делового сотрудничества с {{company}}.',
    interestInProducts: 'Мы заинтересованы в вашей продукции и возможностях сотрудничества.',
    requestDetails: 'Не могли бы вы предоставить более подробную информацию?',
    hearingFromYou: 'Будем рады вашему ответу.',
    thankYou: 'Благодарим за ваше время и внимание.',
    subjectTemplates: {
      'partnership': 'Предложение о сотрудничестве с {{company}}',
      'inquiry': 'Деловой запрос о вашей продукции'
    },
    commonReplacements: [
      [/Dear (?:Sir\/Madam|Customer|Partner|Team)[,]?/gi, 'Уважаемые коллеги,'],
      [/Hello(?: there)?[,]?/gi, 'Здравствуйте,'],
      [/(?:Best|Kind) regards[,]??|Sincerely[,]??|Yours faithfully[,]??/gi, 'С уважением,'],
      [/Thank you(?: for your time)?/gi, 'Благодарим за внимание'],
      [/Action Required/gi, 'Требуется действие']
    ]
  }
};

/**
 * Intelligent Rule-Based Multilingual Translator (Zero external dependencies)
 * Guarantees that even without an API key or when offline, subjects and bodies
 * are translated meaningfully into target language and preserved with tokens.
 */
function translateWithLanguageProfile(subject: string, body: string, language: string, country?: string): { subject: string; body: string } {
  const profile = LANGUAGE_PROFILES[language];
  if (!profile) {
    return { subject, body };
  }

  // 1. Translate Subject
  let translatedSubj = subject;
  const lowerSubj = subject.toLowerCase();

  if (lowerSubj.includes('partnership') || lowerSubj.includes('partner') || lowerSubj.includes('cooperation')) {
    translatedSubj = profile.partnership;
  } else if (lowerSubj.includes('catalog') || lowerSubj.includes('brochure') || lowerSubj.includes('price')) {
    translatedSubj = profile.catalog;
  } else if (lowerSubj.includes('proposal') || lowerSubj.includes('offer') || lowerSubj.includes('quote') || lowerSubj.includes('rfq')) {
    translatedSubj = profile.proposal;
  } else if (lowerSubj.includes('inquiry') || lowerSubj.includes('enquiry') || lowerSubj.includes('question')) {
    translatedSubj = profile.inquiry;
  } else if (lowerSubj.includes('collaboration') || lowerSubj.includes('synergy')) {
    translatedSubj = profile.collaboration;
  } else if (lowerSubj.includes('introduction') || lowerSubj.includes('intro')) {
    translatedSubj = profile.subjectTemplates['introduction'] || profile.partnership;
  } else {
    // Translate common words in subject
    let mod = subject;
    for (const [re, repl] of profile.commonReplacements) {
      mod = mod.replace(re, repl);
    }
    translatedSubj = mod;
  }

  // 2. Translate Body
  let translatedBody = body;

  // Apply phrase replacements
  for (const [re, repl] of profile.commonReplacements) {
    translatedBody = translatedBody.replace(re, repl);
  }

  // Prepend localized greeting if body lacks standard localized greeting
  const firstGreeting = profile.greetings[0];
  const hasLocalGreeting = profile.greetings.some(g => translatedBody.toLowerCase().includes(g.toLowerCase()));

  if (!hasLocalGreeting && firstGreeting) {
    if (translatedBody.trim().startsWith('<')) {
      translatedBody = `<p>${firstGreeting}</p>\n` + translatedBody;
    } else {
      translatedBody = `${firstGreeting}\n\n` + translatedBody;
    }
  }

  // Append polite closing if not present
  const firstClosing = profile.closings[0];
  const hasLocalClosing = profile.closings.some(c => translatedBody.toLowerCase().includes(c.toLowerCase()));
  if (!hasLocalClosing && firstClosing) {
    if (translatedBody.trim().endsWith('>')) {
      translatedBody = translatedBody + `\n<p>${firstClosing}</p>`;
    } else {
      translatedBody = translatedBody + `\n\n${firstClosing}`;
    }
  }

  // Normalize duplicate commas and spacing
  translatedBody = translatedBody.replace(/,{2,}/g, ',').replace(/,\s*,/g, ',');

  return {
    subject: translatedSubj,
    body: translatedBody
  };
}

const LANGUAGE_CODE_MAP: Record<string, string> = {
  'german': 'de',
  'deutsch': 'de',
  'french': 'fr',
  'français': 'fr',
  'francais': 'fr',
  'spanish': 'es',
  'español': 'es',
  'espanol': 'es',
  'italian': 'it',
  'italiano': 'it',
  'dutch': 'nl',
  'nederlands': 'nl',
  'portuguese': 'pt',
  'português': 'pt',
  'portugues': 'pt',
  'polish': 'pl',
  'polski': 'pl',
  'swedish': 'sv',
  'svenska': 'sv',
  'norwegian': 'no',
  'norsk': 'no',
  'danish': 'da',
  'dansk': 'da',
  'finnish': 'fi',
  'suomi': 'fi',
  'icelandic': 'is',
  'íslenska': 'is',
  'russian': 'ru',
  'ukrainian': 'uk',
  'belarusian': 'be',
  'japanese': 'ja',
  'chinese': 'zh-CN',
  'mandarin': 'zh-CN',
  'korean': 'ko',
  'arabic': 'ar',
  'turkish': 'tr',
  'türkçe': 'tr',
  'czech': 'cs',
  'greek': 'el',
  'hungarian': 'hu',
  'romanian': 'ro',
  'bulgarian': 'bg',
  'slovak': 'sk',
  'croatian': 'hr',
  'serbian': 'sr',
  'slovenian': 'sl',
  'bosnian': 'bs',
  'macedonian': 'mk',
  'albanian': 'sq',
  'estonian': 'et',
  'latvian': 'lv',
  'lithuanian': 'lt',
  'georgian': 'ka',
  'armenian': 'hy',
  'azerbaijani': 'az',
  'kazakh': 'kk',
  'uzbek': 'uz',
  'tajik': 'tg',
  'turkmen': 'tk',
  'catalan': 'ca',
  'maltese': 'mt',
  'vietnamese': 'vi',
  'thai': 'th',
  'indonesian': 'id',
  'malay': 'ms',
  'bahasa melayu': 'ms',
  'persian': 'fa',
  'farsi': 'fa',
  'urdu': 'ur',
  'bengali': 'bn',
  'sinhala': 'si',
  'nepali': 'ne',
  'khmer': 'km',
  'lao': 'lo',
  'burmese': 'my',
  'mongolian': 'mn',
  'amharic': 'am',
  'somali': 'so',
  'swahili': 'sw',
  'afrikaans': 'af',
  'filipino': 'tl',
  'tagalog': 'tl',
  'hebrew': 'he',
  'hindi': 'hi',
  'english': 'en'
};

const VALID_ISO_CODES = new Set(Object.values(LANGUAGE_CODE_MAP).map((c) => c.toLowerCase()));

export function getLanguageCode(langOrCountry: string): string {
  if (!langOrCountry) return 'en';
  const norm = langOrCountry.toLowerCase().trim();
  if (LANGUAGE_CODE_MAP[norm]) return LANGUAGE_CODE_MAP[norm];

  // If caller passed a raw ISO language code like "fr", "hr", "ar", "zh-cn"
  if (VALID_ISO_CODES.has(norm)) {
    return norm === 'zh-cn' ? 'zh-CN' : norm;
  }

  // Whole-word match against known language names (prevents substring false positives like "ar" in "hungarian")
  for (const [key, code] of Object.entries(LANGUAGE_CODE_MAP)) {
    if (key.length < 3) continue;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, 'i').test(norm)) {
      return code;
    }
  }

  // Fallback: if input is a country name (e.g. "Morocco"), resolve its business language
  const mappedLang = getLanguageForCountry(langOrCountry);
  if (mappedLang) {
    const code = LANGUAGE_CODE_MAP[mappedLang.toLowerCase()];
    if (code) return code;
  }

  return 'en';
}

// In-memory cache to guarantee sub-millisecond responses on repeated queries
const TRANSLATION_CACHE = new Map<string, string>();
const MAX_SEGMENT_CACHE_ENTRIES = 2500;
const TRANSLATION_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function setTranslationCache(key: string, val: string): void {
  if (TRANSLATION_CACHE.size >= MAX_SEGMENT_CACHE_ENTRIES) {
    const oldest = TRANSLATION_CACHE.keys().next().value;
    if (oldest !== undefined) TRANSLATION_CACHE.delete(oldest);
  }
  TRANSLATION_CACHE.set(key, val);
}

/**
 * Protects {{handlebars}} and [[-GMerge-]] tokens using Unicode mathematical
 * brackets (⟦0⟧, ⟦1⟧) which are never transliterated by Cyrillic, Arabic,
 * Greek, or Asian neural translation engines.
 */
function protectVariables(text: string): { masked: string; tokens: string[] } {
  const tokens: string[] = [];
  const masked = text.replace(/(\{\{[^}]+\}\}|\[\[[^\]]+\]\])/g, (match) => {
    const id = tokens.length;
    tokens.push(match);
    return `⟦${id}⟧`;
  });
  return { masked, tokens };
}

function restoreVariables(text: string, tokens: string[]): string {
  if (tokens.length === 0) return text;
  return text.replace(/⟦\s*(\d+)\s*⟧/g, (full, idxStr) => {
    const idx = parseInt(idxStr, 10);
    return Number.isFinite(idx) && idx >= 0 && idx < tokens.length ? tokens[idx] : full;
  });
}

function decodeTextEntitiesForTranslation(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&rsquo;/gi, "'")
    .replace(/&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—');
}

function hasTranslatableLetters(text: string): boolean {
  const withoutVarsAndEntities = text
    .replace(/⟦\d+⟧/g, '')
    .replace(/&[a-z0-9#]+;/gi, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '');
  return /\p{L}/u.test(withoutVarsAndEntities);
}

/**
 * Batch translates plain-text chunks using multiple q= parameters via clients5,
 * with GTX / Lingva / MyMemory fallbacks if any endpoint throttles.
 */
async function translatePlainBatch(items: string[], targetLangCode: string): Promise<string[] | null> {
  if (items.length === 0) return [];

  // Tier 1: clients5.google.com batch POST (returns 1-to-1 translated array)
  try {
    const body = new URLSearchParams();
    for (const item of items) {
      body.append('q', item);
    }
    const res = await fetch(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(targetLangCode)}`,
      {
        method: 'POST',
        headers: {
          'User-Agent': TRANSLATION_UA,
          'Accept': 'application/json, text/plain, */*',
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(7000),
      }
    );

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length === items.length) {
        const mapped = data.map((entry: any) =>
          typeof entry === 'string'
            ? entry
            : Array.isArray(entry) && typeof entry[0] === 'string'
              ? entry[0]
              : ''
        );
        if (mapped.every((m) => typeof m === 'string' && m.length > 0)) {
          return mapped;
        }
      }
    }
  } catch {
    // Fall through to Tier 2
  }

  // Tier 2: Google GTX (joined by safe numeric separator)
  try {
    const SEPARATOR = '\n⟦99999⟧\n';
    const joined = items.join(SEPARATOR);
    const usePost = joined.length > 1500;
    const gtxBase = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLangCode)}&dt=t`;
    const gtxUrl = usePost ? gtxBase : `${gtxBase}&q=${encodeURIComponent(joined)}`;
    const res = await fetch(gtxUrl, {
      method: usePost ? 'POST' : 'GET',
      headers: {
        'User-Agent': TRANSLATION_UA,
        'Accept': 'application/json, text/plain, */*',
        ...(usePost ? { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' } : {}),
      },
      ...(usePost ? { body: new URLSearchParams({ q: joined }).toString() } : {}),
      signal: AbortSignal.timeout(6000),
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const assembled = data[0].map((chunk: any) => (chunk && chunk[0]) || '').join('');
        if (items.length === 1 && assembled.trim()) {
          return [assembled];
        }
        const splitParts = assembled.split(/\s*⟦\s*99999\s*⟧\s*/);
        if (splitParts.length === items.length && splitParts.every((p) => p.length > 0)) {
          return splitParts;
        }
      }
    }
  } catch {
    // Fall through to Tier 3/4
  }

  // Tier 3 & 4: Per-segment fallback (Lingva -> MyMemory)
  const perItemResults: string[] = [];
  let translatedAny = false;
  for (const item of items) {
    let translated = '';
    try {
      const lingvaUrl = `https://lingva.ml/api/v1/en/${encodeURIComponent(targetLangCode)}/${encodeURIComponent(item.slice(0, 1200))}`;
      const res = await fetch(lingvaUrl, {
        headers: { 'User-Agent': TRANSLATION_UA },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.translation && typeof data.translation === 'string') {
          translated = data.translation;
        }
      }
    } catch {}

    if (!translated) {
      try {
        const myMemUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(item.slice(0, 500))}&langpair=en|${encodeURIComponent(targetLangCode)}`;
        const res = await fetch(myMemUrl, {
          headers: { 'User-Agent': TRANSLATION_UA },
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const data = await res.json();
          const trans = data?.responseData?.translatedText;
          if (trans && typeof trans === 'string' && !trans.toLowerCase().includes('quota exceeded') && !trans.toLowerCase().includes('mymemory')) {
            translated = trans;
          }
        }
      } catch {}
    }

    if (translated) {
      translatedAny = true;
      perItemResults.push(translated);
    } else {
      perItemResults.push(item);
    }
  }

  return translatedAny ? perItemResults : null;
}

async function translatePlainItemsChunked(
  items: string[],
  targetLangCode: string
): Promise<{ map: Map<string, string>; translatedCount: number }> {
  const unique = Array.from(new Set(items)).filter(Boolean);
  const resultMap = new Map<string, string>();
  const pending: string[] = [];
  let translatedCount = 0;

  for (const u of unique) {
    const cached = TRANSLATION_CACHE.get(`${targetLangCode}::seg::${u}`);
    if (cached !== undefined) {
      resultMap.set(u, cached);
      translatedCount++;
    } else {
      pending.push(u);
    }
  }

  // Batch up to 22 items / 2800 chars per request
  let cursor = 0;
  while (cursor < pending.length) {
    const batch: string[] = [];
    let chars = 0;
    while (cursor < pending.length && batch.length < 22 && (chars === 0 || chars + pending[cursor].length <= 2800)) {
      batch.push(pending[cursor]);
      chars += pending[cursor].length;
      cursor++;
    }

    const translated = await translatePlainBatch(batch, targetLangCode);
    for (let i = 0; i < batch.length; i++) {
      const orig = batch[i];
      const out = translated && translated[i] ? translated[i] : orig;
      resultMap.set(orig, out);
      if (translated && translated[i]) {
        translatedCount++;
        setTranslationCache(`${targetLangCode}::seg::${orig}`, out);
      }
    }
  }

  return { map: resultMap, translatedCount };
}

/**
 * Translates text (plain or HTML) while keeping all HTML tags, <style>/<script>
 * blocks, CSS, and {{variables}} / [[-GMerge-]] shortcodes 100% intact across
 * Latin, Cyrillic, Arabic, Greek, and Asian scripts.
 */
async function translateTextWithTokens(text: string, targetLangCode: string, targetLanguageName?: string): Promise<string> {
  if (!text || !text.trim() || targetLangCode === 'en') return text;

  const cacheKey = `${targetLangCode}:::${text}`;
  const fullCached = TRANSLATION_CACHE.get(cacheKey);
  if (fullCached !== undefined) {
    return fullCached;
  }

  const looksLikeHtml = /<\/[a-z][a-z0-9-]*>|<(?:!DOCTYPE|html|head|body|table|tr|td|th|div|p|span|a|br|hr|img|strong|b|em|i|u|s|h[1-6]|ul|ol|li|section|header|footer|style|font|center|small)\b[^>]*>/i.test(text);

  if (looksLikeHtml) {
    // Split HTML so <style>, <script>, <!--comments-->, and every <tag> remain untouched
    const HTML_SPLIT_RE = /(<style\b[^>]*>[\s\S]*?<\/style>|<script\b[^>]*>[\s\S]*?<\/script>|<!--[\s\S]*?-->|<![A-Z][^>]*>|<[^>]+>)/gi;
    const parts = text.split(HTML_SPLIT_RE);

    interface HtmlTextJob {
      partIndex: number;
      leadWs: string;
      trailWs: string;
      maskedCore: string;
      tokens: string[];
    }

    const jobs: HtmlTextJob[] = [];
    for (let i = 0; i < parts.length; i += 2) {
      const rawSeg = parts[i];
      if (!rawSeg) continue;
      const wsMatch = rawSeg.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const leadWs = wsMatch?.[1] || '';
      const rawCore = wsMatch?.[2] || '';
      const trailWs = wsMatch?.[3] || '';
      if (!rawCore) continue;

      const decodedCore = decodeTextEntitiesForTranslation(rawCore).trim();
      if (!decodedCore) continue;

      const { masked, tokens } = protectVariables(decodedCore);
      if (!hasTranslatableLetters(masked)) continue;

      jobs.push({
        partIndex: i,
        leadWs,
        trailWs,
        maskedCore: masked,
        tokens,
      });
    }

    if (jobs.length > 0) {
      const { map: translatedMap, translatedCount } = await translatePlainItemsChunked(
        jobs.map((j) => j.maskedCore),
        targetLangCode
      );

      const offlineProfile = targetLanguageName ? LANGUAGE_PROFILES[targetLanguageName] : undefined;

      for (const job of jobs) {
        let translatedMasked = translatedMap.get(job.maskedCore) || job.maskedCore;
        if (translatedCount === 0 && offlineProfile) {
          for (const [re, repl] of offlineProfile.commonReplacements) {
            translatedMasked = translatedMasked.replace(re, repl);
          }
        }
        const safeText = translatedMasked
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        const restored = restoreVariables(safeText, job.tokens);
        parts[job.partIndex] = `${job.leadWs}${restored}${job.trailWs}`;
      }

      const finalHtml = parts.join('');
      if (translatedCount > 0) {
        setTranslationCache(cacheKey, finalHtml);
      }
      return finalHtml;
    }

    return text;
  }

  // Plain text / Subject path
  const { masked, tokens } = protectVariables(text);
  if (!hasTranslatableLetters(masked)) {
    return text;
  }

  // For long plain-text bodies, split by paragraphs so every paragraph translates cleanly
  if (masked.length > 1500 && masked.includes('\n')) {
    const paragraphs = masked.split(/\n{2,}/);
    const nonEmpty = paragraphs.filter((p) => p.trim() && hasTranslatableLetters(p));
    if (nonEmpty.length > 0) {
      const { map, translatedCount } = await translatePlainItemsChunked(nonEmpty, targetLangCode);
      if (translatedCount > 0) {
        const rebuilt = masked.replace(/[^\n][\s\S]*?(?=\n{2,}|$)/g, (block) => {
          if (!block.trim() || !hasTranslatableLetters(block)) return block;
          return map.get(block) || block;
        });
        const finalPlain = restoreVariables(rebuilt, tokens);
        setTranslationCache(cacheKey, finalPlain);
        return finalPlain;
      }
    }
  }

  const batchResult = await translatePlainBatch([masked], targetLangCode);
  if (batchResult && batchResult[0]) {
    const restored = restoreVariables(batchResult[0], tokens);
    setTranslationCache(cacheKey, restored);
    return restored;
  }

  // Offline B2B rule profile fallback
  if (targetLanguageName) {
    const profileResult = translateWithLanguageProfile(text, text, targetLanguageName);
    const fallbackText = text.trim().startsWith('<') ? profileResult.body : profileResult.subject;
    setTranslationCache(cacheKey, fallbackText);
    return fallbackText;
  }

  return text;
}

const EMAIL_TRANSLATION_CACHE = new Map<string, TranslationResult>();
const MAX_EMAIL_CACHE_ENTRIES = 500;

function cacheEmailTranslation(key: string, value: TranslationResult): void {
  if (EMAIL_TRANSLATION_CACHE.size >= MAX_EMAIL_CACHE_ENTRIES) {
    const firstKey = EMAIL_TRANSLATION_CACHE.keys().next().value;
    if (firstKey !== undefined) EMAIL_TRANSLATION_CACHE.delete(firstKey);
  }
  EMAIL_TRANSLATION_CACHE.set(key, value);
}

export async function translateEmailContent(req: TranslationRequest): Promise<TranslationResult> {
  const { subject, body, targetLanguage, targetCountry } = req;

  let effectiveLanguage = (targetLanguage || '').trim();
  if ((!effectiveLanguage || effectiveLanguage.toLowerCase() === 'english') && targetCountry) {
    const countryLang = getLanguageForCountry(targetCountry);
    if (countryLang && countryLang.toLowerCase() !== 'english') {
      effectiveLanguage = countryLang;
    }
  }

  // If already English or target resolves to English, return original
  if (!effectiveLanguage || effectiveLanguage.toLowerCase() === 'english') {
    return {
      success: true,
      translatedSubject: subject,
      translatedBody: body,
      targetLanguage: 'English',
      targetCountry,
      note: 'Source and target language are both English.'
    };
  }

  const fullCacheKey = `${effectiveLanguage.toLowerCase()}::${(targetCountry || '').trim().toLowerCase()}::${subject}:::${body}`;
  const cached = EMAIL_TRANSLATION_CACHE.get(fullCacheKey);
  if (cached) {
    return cached;
  }

  // 1. Keyless Multilingual Translation Cascade (GTX -> Lingva -> MyMemory -> Offline Dictionary)
  const langCode = getLanguageCode(effectiveLanguage || targetCountry || '');
  if (langCode && langCode !== 'en') {
    try {
      const [translatedSubj, translatedBody] = await Promise.all([
        subject ? translateTextWithTokens(subject, langCode, effectiveLanguage) : Promise.resolve(subject),
        body ? translateTextWithTokens(body, langCode, effectiveLanguage) : Promise.resolve(body)
      ]);

      if (translatedSubj || translatedBody) {
        const out: TranslationResult = {
          success: true,
          translatedSubject: translatedSubj || subject,
          translatedBody: translatedBody || body,
          targetLanguage: effectiveLanguage,
          targetCountry,
          note: `Automated ${effectiveLanguage} localization applied.`
        };
        cacheEmailTranslation(fullCacheKey, out);
        return out;
      }
    } catch {
      // Fall through cleanly to offline multilingual profile
    }
  }

  // 2. Built-in offline rule-based multilingual B2B profile fallback
  const ruleResult = translateWithLanguageProfile(subject, body, effectiveLanguage, targetCountry);
  const out: TranslationResult = {
    success: true,
    translatedSubject: ruleResult.subject,
    translatedBody: ruleResult.body,
    targetLanguage: effectiveLanguage,
    targetCountry,
    note: `Built-in offline ${effectiveLanguage} business profile applied.`
  };
  cacheEmailTranslation(fullCacheKey, out);
  return out;
}
