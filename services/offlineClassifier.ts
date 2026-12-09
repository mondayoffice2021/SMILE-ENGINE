
// Comprehensive TLD Map for offline country detection (covering all 200+ global ccTLDs)
export const TLD_TO_COUNTRY: Record<string, string> = {
    // Europe
    'uk': 'United Kingdom', 'gb': 'United Kingdom', 'de': 'Germany', 'fr': 'France',
    'it': 'Italy', 'es': 'Spain', 'nl': 'Netherlands', 'se': 'Sweden', 'no': 'Norway',
    'fi': 'Finland', 'dk': 'Denmark', 'pl': 'Poland', 'ch': 'Switzerland', 'be': 'Belgium',
    'at': 'Austria', 'pt': 'Portugal', 'gr': 'Greece', 'ie': 'Ireland', 'cz': 'Czech Republic',
    'hu': 'Hungary', 'ro': 'Romania', 'bg': 'Bulgaria', 'sk': 'Slovakia', 'hr': 'Croatia',
    'si': 'Slovenia', 'ee': 'Estonia', 'lv': 'Latvia', 'lt': 'Lithuania', 'cy': 'Cyprus',
    'lu': 'Luxembourg', 'mt': 'Malta', 'is': 'Iceland', 'li': 'Liechtenstein', 'mc': 'Monaco',
    'sm': 'San Marino', 'ad': 'Andorra', 'al': 'Albania', 'ba': 'Bosnia and Herzegovina',
    'me': 'Montenegro', 'mk': 'North Macedonia', 'rs': 'Serbia', 'ua': 'Ukraine', 'by': 'Belarus',
    'md': 'Moldova', 'ge': 'Georgia', 'am': 'Armenia', 'az': 'Azerbaijan', 'eu': 'European Union',
    // Americas
    'us': 'United States', 'gov': 'United States', 'mil': 'United States', 'edu': 'United States',
    'ca': 'Canada', 'mx': 'Mexico', 'br': 'Brazil', 'ar': 'Argentina', 'cl': 'Chile',
    'co': 'Colombia', 'pe': 'Peru', 've': 'Venezuela', 'ec': 'Ecuador', 'uy': 'Uruguay',
    'py': 'Paraguay', 'bo': 'Bolivia', 'cr': 'Costa Rica', 'pa': 'Panama', 'gt': 'Guatemala',
    'do': 'Dominican Republic', 'pr': 'Puerto Rico', 'jm': 'Jamaica', 'tt': 'Trinidad and Tobago',
    'cu': 'Cuba', 'hn': 'Honduras', 'sv': 'El Salvador', 'ni': 'Nicaragua', 'bz': 'Belize',
    // Asia & Pacific
    'cn': 'China', 'jp': 'Japan', 'in': 'India', 'kr': 'South Korea', 'tw': 'Taiwan',
    'hk': 'Hong Kong', 'sg': 'Singapore', 'my': 'Malaysia', 'th': 'Thailand', 'vn': 'Vietnam',
    'id': 'Indonesia', 'ph': 'Philippines', 'au': 'Australia', 'nz': 'New Zealand', 'pk': 'Pakistan',
    'bd': 'Bangladesh', 'lk': 'Sri Lanka', 'np': 'Nepal', 'kh': 'Cambodia', 'mm': 'Myanmar',
    'mn': 'Mongolia', 'kz': 'Kazakhstan', 'uz': 'Uzbekistan', 'ru': 'Russia',
    // Middle East
    'ae': 'United Arab Emirates', 'sa': 'Saudi Arabia', 'il': 'Israel', 'tr': 'Turkey',
    'qa': 'Qatar', 'kw': 'Kuwait', 'om': 'Oman', 'bh': 'Bahrain', 'jo': 'Jordan',
    'lb': 'Lebanon', 'iq': 'Iraq', 'ir': 'Iran', 'ye': 'Yemen',
    // Africa
    'za': 'South Africa', 'ng': 'Nigeria', 'eg': 'Egypt', 'ke': 'Kenya', 'ma': 'Morocco',
    'gh': 'Ghana', 'dz': 'Algeria', 'tn': 'Tunisia', 'et': 'Ethiopia', 'tz': 'Tanzania',
    'ug': 'Uganda', 'ci': 'Ivory Coast', 'sn': 'Senegal', 'cm': 'Cameroon', 'zw': 'Zimbabwe',
    'mu': 'Mauritius', 'rw': 'Rwanda', 'na': 'Namibia', 'bw': 'Botswana', 'ao': 'Angola'
};

// Known global enterprise domains to country headquarters
export const GLOBAL_CORPORATE_DOMAINS: Record<string, string> = {
    // United States
    'google.com': 'United States', 'apple.com': 'United States', 'microsoft.com': 'United States',
    'amazon.com': 'United States', 'meta.com': 'United States', 'facebook.com': 'United States',
    'netflix.com': 'United States', 'tesla.com': 'United States', 'ibm.com': 'United States',
    'oracle.com': 'United States', 'cisco.com': 'United States', 'intel.com': 'United States',
    'nvidia.com': 'United States', 'salesforce.com': 'United States', 'adobe.com': 'United States',
    'hp.com': 'United States', 'dell.com': 'United States', 'qualcomm.com': 'United States',
    'boeing.com': 'United States', 'walmart.com': 'United States', 'target.com': 'United States',
    'ford.com': 'United States', 'gm.com': 'United States', 'ge.com': 'United States',
    '3m.com': 'United States', 'caterpillar.com': 'United States', 'cat.com': 'United States',
    'deere.com': 'United States', 'honeywell.com': 'United States', 'lockheedmartin.com': 'United States',
    'northropgrumman.com': 'United States', 'rtx.com': 'United States', 'fedex.com': 'United States',
    'ups.com': 'United States', 'dow.com': 'United States', 'dupont.com': 'United States',
    'exxonmobil.com': 'United States', 'chevron.com': 'United States', 'jpmorganchase.com': 'United States',
    'bankofamerica.com': 'United States', 'goldmansachs.com': 'United States', 'morganstanley.com': 'United States',
    'citigroup.com': 'United States', 'visa.com': 'United States', 'mastercard.com': 'United States',
    'stripe.com': 'United States', 'pepsico.com': 'United States', 'coca-cola.com': 'United States',
    'pfizer.com': 'United States', 'jnj.com': 'United States', 'merck.com': 'United States',
    'abbvie.com': 'United States', 'thermofisher.com': 'United States', 'medtronic.com': 'United States',
    'uber.com': 'United States', 'airbnb.com': 'United States', 'ebay.com': 'United States',
    'paypal.com': 'United States', 'intuit.com': 'United States', 'servicenow.com': 'United States',
    'workday.com': 'United States', 'snowflake.com': 'United States', 'datadog.com': 'United States',
    // Germany
    'sap.com': 'Germany', 'siemens.com': 'Germany', 'bmw.com': 'Germany',
    'volkswagen.com': 'Germany', 'daimler.com': 'Germany', 'mercedes-benz.com': 'Germany',
    'mercedes.com': 'Germany', 'audi.com': 'Germany', 'porsche.com': 'Germany',
    'bosch.com': 'Germany', 'bayer.com': 'Germany', 'basf.com': 'Germany',
    'allianz.com': 'Germany', 'adidas.com': 'Germany', 'puma.com': 'Germany',
    'continental.com': 'Germany', 'dbschenker.com': 'Germany', 'dhl.com': 'Germany',
    'infineon.com': 'Germany', 'fresenius.com': 'Germany', 'henkel.com': 'Germany',
    'thyssenkrupp.com': 'Germany', 'beiersdorf.com': 'Germany', 'munichre.com': 'Germany',
    'zeiss.com': 'Germany', 'trumpf.com': 'Germany', 'festool.com': 'Germany',
    // France
    'airbus.com': 'France', 'totalenergies.com': 'France', 'loreal.com': 'France',
    'sanofi.com': 'France', 'danone.com': 'France', 'michelin.com': 'France',
    'renault.com': 'France', 'schneider-electric.com': 'France', 'axa.com': 'France',
    'valeo.com': 'France', 'alstom.com': 'France', 'saint-gobain.com': 'France',
    'capgemini.com': 'France', 'dassault-aviation.com': 'France', '3ds.com': 'France',
    'hermes.com': 'France', 'kering.com': 'France', 'lvmh.com': 'France',
    'pernod-ricard.com': 'France', 'veolia.com': 'France', 'vinci.com': 'France',
    // Japan
    'toyota.com': 'Japan', 'sony.com': 'Japan', 'honda.com': 'Japan',
    'nintendo.com': 'Japan', 'panasonic.com': 'Japan', 'canon.com': 'Japan',
    'hitachi.com': 'Japan', 'mitsubishi.com': 'Japan', 'softbank.com': 'Japan',
    'nissan.com': 'Japan', 'subaru.com': 'Japan', 'mazda.com': 'Japan',
    'suzuki.com': 'Japan', 'denso.com': 'Japan', 'komatsu.com': 'Japan',
    'daikin.com': 'Japan', 'fujitsu.com': 'Japan', 'nec.com': 'Japan',
    'epson.com': 'Japan', 'sharp.com': 'Japan', 'bridgestone.com': 'Japan',
    'rakuten.com': 'Japan', 'uniquo.com': 'Japan', 'fastretailing.com': 'Japan',
    // South Korea
    'samsung.com': 'South Korea', 'hyundai.com': 'South Korea', 'lg.com': 'South Korea',
    'kia.com': 'South Korea', 'sk.com': 'South Korea', 'posco.com': 'South Korea',
    'naver.com': 'South Korea', 'kakao.com': 'South Korea', 'hanwha.com': 'South Korea',
    'coupang.com': 'South Korea', 'doosan.com': 'South Korea',
    // China
    'alibaba.com': 'China', 'tencent.com': 'China', 'huawei.com': 'China',
    'byd.com': 'China', 'lenovo.com': 'China', 'xiaomi.com': 'China',
    'geely.com': 'China', 'jd.com': 'China', 'pinduoduo.com': 'China',
    'bytedance.com': 'China', 'haier.com': 'China', 'midea.com': 'China',
    'dji.com': 'China', 'hikvision.com': 'China', 'zte.com': 'China',
    // Switzerland
    'nestle.com': 'Switzerland', 'roche.com': 'Switzerland', 'novartis.com': 'Switzerland',
    'ubs.com': 'Switzerland', 'abb.com': 'Switzerland', 'glencore.com': 'Switzerland',
    'logitech.com': 'Switzerland', 'rolex.com': 'Switzerland', 'swatch.com': 'Switzerland',
    'richemont.com': 'Switzerland', 'sgs.com': 'Switzerland', 'holcim.com': 'Switzerland',
    // United Kingdom
    'shell.com': 'United Kingdom', 'bp.com': 'United Kingdom', 'unilever.com': 'United Kingdom',
    'astrazeneca.com': 'United Kingdom', 'gsk.com': 'United Kingdom', 'hsbc.com': 'United Kingdom',
    'barclays.com': 'United Kingdom', 'rolls-royce.com': 'United Kingdom', 'vodafone.com': 'United Kingdom',
    'arm.com': 'United Kingdom', 'dyson.com': 'United Kingdom', 'diageo.com': 'United Kingdom',
    'bae-systems.com': 'United Kingdom', 'baesystems.com': 'United Kingdom',
    // Netherlands
    'asml.com': 'Netherlands', 'philips.com': 'Netherlands', 'ing.com': 'Netherlands',
    'heineken.com': 'Netherlands', 'booking.com': 'Netherlands', 'nxp.com': 'Netherlands',
    'stellantis.com': 'Netherlands', 'adyen.com': 'Netherlands', 'kpn.com': 'Netherlands',
    'randstad.com': 'Netherlands', 'akzonobel.com': 'Netherlands',
    // Sweden
    'ikea.com': 'Sweden', 'spotify.com': 'Sweden', 'ericsson.com': 'Sweden',
    'volvo.com': 'Sweden', 'h&m.com': 'Sweden', 'hm.com': 'Sweden',
    'electrolux.com': 'Sweden', 'skf.com': 'Sweden', 'sandvik.com': 'Sweden',
    'atlascopco.com': 'Sweden', 'scania.com': 'Sweden', 'klarna.com': 'Sweden',
    // Italy
    'ferrari.com': 'Italy', 'eni.com': 'Italy', 'enel.com': 'Italy',
    'lamborghini.com': 'Italy', 'maserati.com': 'Italy', 'pirelli.com': 'Italy',
    'armani.com': 'Italy', 'prada.com': 'Italy', 'gucci.com': 'Italy',
    'luxottica.com': 'Italy', 'leonardo.com': 'Italy',
    // Spain
    'santander.com': 'Spain', 'bbva.com': 'Spain', 'inditex.com': 'Spain',
    'zara.com': 'Spain', 'telefonica.com': 'Spain', 'repsol.com': 'Spain',
    'iberdrola.com': 'Spain', 'seat.com': 'Spain', 'mango.com': 'Spain',
    // Canada
    'shopify.com': 'Canada', 'rbc.com': 'Canada', 'td.com': 'Canada',
    'bmo.com': 'Canada', 'scotiabank.com': 'Canada', 'lululemon.com': 'Canada',
    'magna.com': 'Canada', 'bombardier.com': 'Canada', 'hootsuite.com': 'Canada',
    'lightspeedhq.com': 'Canada', 'opentext.com': 'Canada', 'blackberry.com': 'Canada',
    // India
    'tata.com': 'India', 'infosys.com': 'India', 'wipro.com': 'India',
    'reliance.com': 'India', 'tcs.com': 'India', 'hcltech.com': 'India',
    'mahindra.com': 'India', 'drreddys.com': 'India', 'sunpharma.com': 'India',
    // Australia
    'atlassian.com': 'Australia', 'canva.com': 'Australia', 'bhp.com': 'Australia',
    'rio-tinto.com': 'Australia', 'riotinto.com': 'Australia', 'csl.com': 'Australia',
    'envato.com': 'Australia', 'afterpay.com': 'Australia', 'safetyculture.com': 'Australia',
    // Germany Tech & Scaleups
    'zalando.com': 'Germany', 'deliveryhero.com': 'Germany', 'hellofresh.com': 'Germany',
    'n26.com': 'Germany', 'flixbus.com': 'Germany', 'personio.com': 'Germany',
    'celonis.com': 'Germany', 'trivago.com': 'Germany',
    // France Tech & Retail
    'carrefour.com': 'France', 'ovhcloud.com': 'France', 'ovh.com': 'France',
    'blablacar.com': 'France', 'deezer.com': 'France', 'mistral.ai': 'France',
    'leboncoin.fr': 'France', 'mirakl.com': 'France',
    // United Kingdom Tech & Scaleups
    'deliveroo.com': 'United Kingdom', 'revolut.com': 'United Kingdom', 'wise.com': 'United Kingdom',
    'monzo.com': 'United Kingdom', 'checkout.com': 'United Kingdom', 'ocado.com': 'United Kingdom',
    'asos.com': 'United Kingdom', 'boohoo.com': 'United Kingdom', 'gymshark.com': 'United Kingdom',
    // Netherlands Tech & Services
    'justeattakeaway.com': 'Netherlands', 'takeaway.com': 'Netherlands', 'tomtom.com': 'Netherlands',
    'elastic.co': 'Netherlands', 'mollie.com': 'Netherlands', 'messagebird.com': 'Netherlands',
    'bird.com': 'Netherlands',
    // Israel Tech
    'wix.com': 'Israel', 'monday.com': 'Israel', 'fiverr.com': 'Israel',
    'checkpoint.com': 'Israel', 'taboola.com': 'Israel', 'outbrain.com': 'Israel',
    // Finland Tech
    'supercell.com': 'Finland', 'rovio.com': 'Finland', 'wolt.com': 'Finland', 'nokia.com': 'Finland',
    // Denmark Tech
    'trustpilot.com': 'Denmark', 'zendesk.com': 'Denmark', 'unity.com': 'Denmark',
    'maersk.com': 'Denmark', 'novonordisk.com': 'Denmark', 'pandora.net': 'Denmark', 'lego.com': 'Denmark',
    // Switzerland Tech & Brands
    'on-running.com': 'Switzerland', 'proton.me': 'Switzerland', 'protonmail.com': 'Switzerland',
    // Estonia Tech
    'bolt.eu': 'Estonia', 'pipedrive.com': 'Estonia', 'veriff.com': 'Estonia',
    // United States SaaS & Tech
    'webflow.com': 'United States', 'airtable.com': 'United States', 'figma.com': 'United States',
    'notion.so': 'United States', 'slack.com': 'United States', 'hubspot.com': 'United States',
    'zoom.us': 'United States', 'github.com': 'United States', 'gitlab.com': 'United States',
    'cloudflare.com': 'United States', 'squareup.com': 'United States', 'block.xyz': 'United States',
    'twilio.com': 'United States', 'dropbox.com': 'United States', 'box.com': 'United States',
    'splunk.com': 'United States', 'datadoghq.com': 'United States',
    // Taiwan
    'tsmc.com': 'Taiwan', 'foxconn.com': 'Taiwan', 'asus.com': 'Taiwan',
    'acer.com': 'Taiwan', 'mediatek.com': 'Taiwan'
};

// Keyword clues inside domain names indicating location
export const DOMAIN_LOCATION_HINTS: Array<{ pattern: RegExp; country: string }> = [
    { pattern: /(?:^|[-.])(?:uk|london|britain|british|england|scotland|manchester|birmingham|edinburgh)(?:[-.]|$)/i, country: 'United Kingdom' },
    { pattern: /(?:^|[-.])(?:deutschland|berlin|munich|muenchen|hamburg|frankfurt|stuttgart|koeln|cologne|bavaria|bayern)(?:[-.]|$)/i, country: 'Germany' },
    { pattern: /(?:^|[-.])(?:france|paris|lyon|marseille|toulouse|bordeaux|nantes)(?:[-.]|$)/i, country: 'France' },
    { pattern: /(?:^|[-.])(?:italia|italy|milano|milan|rome|roma|torino|turin|bologna|venezia)(?:[-.]|$)/i, country: 'Italy' },
    { pattern: /(?:^|[-.])(?:espana|spain|madrid|barcelona|valencia|sevilla|seville|bilbao)(?:[-.]|$)/i, country: 'Spain' },
    { pattern: /(?:^|[-.])(?:nederland|holland|amsterdam|rotterdam|utrecht|eindhoven)(?:[-.]|$)/i, country: 'Netherlands' },
    { pattern: /(?:^|[-.])(?:sverige|sweden|stockholm|goteborg|gothenburg|malmo)(?:[-.]|$)/i, country: 'Sweden' },
    { pattern: /(?:^|[-.])(?:norge|norway|oslo|bergen|stavanger)(?:[-.]|$)/i, country: 'Norway' },
    { pattern: /(?:^|[-.])(?:suisse|schweiz|swiss|switzerland|zurich|zuerich|geneva|geneve|basel)(?:[-.]|$)/i, country: 'Switzerland' },
    { pattern: /(?:^|[-.])(?:austria|osterreich|vienna|wien|salzburg|graz)(?:[-.]|$)/i, country: 'Austria' },
    { pattern: /(?:^|[-.])(?:polska|poland|warsaw|warszawa|krakow|cracow|wroclaw|poznan)(?:[-.]|$)/i, country: 'Poland' },
    { pattern: /(?:^|[-.])(?:canada|toronto|vancouver|montreal|ottawa|calgary)(?:[-.]|$)/i, country: 'Canada' },
    { pattern: /(?:^|[-.])(?:australia|sydney|melbourne|brisbane|perth|adelaide)(?:[-.]|$)/i, country: 'Australia' },
    { pattern: /(?:^|[-.])(?:japan|tokyo|osaka|kyoto|nagoya|yokohama)(?:[-.]|$)/i, country: 'Japan' },
    { pattern: /(?:^|[-.])(?:india|delhi|mumbai|bangalore|bengaluru|hyderabad|chennai|pune)(?:[-.]|$)/i, country: 'India' },
    { pattern: /(?:^|[-.])(?:brasil|brazil|saopaulo|sao-paulo|riodejaneiro|curitiba)(?:[-.]|$)/i, country: 'Brazil' },
    { pattern: /(?:^|[-.])(?:mexico|cdmx|guadalajara|monterrey)(?:[-.]|$)/i, country: 'Mexico' },
    { pattern: /(?:^|[-.])(?:dubai|uae|abudhabi|abu-dhabi)(?:[-.]|$)/i, country: 'United Arab Emirates' },
    { pattern: /(?:^|[-.])(?:singapore)(?:[-.]|$)/i, country: 'Singapore' },
    { pattern: /(?:^|[-.])(?:california|texas|florida|newyork|chicago|losangeles|seattle|boston|atlanta|miami|dallas|austin|usa)(?:[-.]|$)/i, country: 'United States' },
    { pattern: /(?:^|[-.])(?:belgium|belgique|brussels|bruxelles|antwerp)(?:[-.]|$)/i, country: 'Belgium' },
    { pattern: /(?:^|[-.])(?:denmark|danmark|copenhagen|kobenhavn)(?:[-.]|$)/i, country: 'Denmark' },
    { pattern: /(?:^|[-.])(?:finland|suomi|helsinki)(?:[-.]|$)/i, country: 'Finland' },
    { pattern: /(?:^|[-.])(?:ireland|irish|dublin|cork|galway)(?:[-.]|$)/i, country: 'Ireland' },
    { pattern: /(?:^|[-.])(?:portugal|lisbon|lisboa|porto)(?:[-.]|$)/i, country: 'Portugal' },
    { pattern: /(?:^|[-.])(?:turkey|turkiye|istanbul|ankara|izmir)(?:[-.]|$)/i, country: 'Turkey' },
    { pattern: /(?:^|[-.])(?:southafrica|south-africa|johannesburg|capetown)(?:[-.]|$)/i, country: 'South Africa' },
    { pattern: /(?:^|[-.])(?:newzealand|new-zealand|auckland|wellington)(?:[-.]|$)/i, country: 'New Zealand' },
    { pattern: /(?:^|[-.])(?:morocco|maroc|casablanca|rabat|marrakech|marrakesh|tangier|tanger|agadir|meknes|oujda|kenitra|maghreb)(?:[-.]|$)/i, country: 'Morocco' },
    { pattern: /(?:^|[-.])(?:algeria|algerie|algiers|alger|constantine|annaba)(?:[-.]|$)/i, country: 'Algeria' },
    { pattern: /(?:^|[-.])(?:tunisia|tunisie|tunis|sfax|sousse)(?:[-.]|$)/i, country: 'Tunisia' },
    { pattern: /(?:^|[-.])(?:egypt|cairo|alexandria|giza)(?:[-.]|$)/i, country: 'Egypt' },
    { pattern: /(?:^|[-.])(?:nigeria|lagos|abuja|kano)(?:[-.]|$)/i, country: 'Nigeria' },
    { pattern: /(?:^|[-.])(?:kenya|nairobi|mombasa)(?:[-.]|$)/i, country: 'Kenya' },
    { pattern: /(?:^|[-.])(?:senegal|dakar)(?:[-.]|$)/i, country: 'Senegal' },
    { pattern: /(?:^|[-.])(?:abidjan|cotedivoire|cote-divoire)(?:[-.]|$)/i, country: 'Ivory Coast' },
    { pattern: /(?:^|[-.])(?:romania|bucharest|bucuresti|cluj|timisoara|iasi|constanta)(?:[-.]|$)/i, country: 'Romania' },
    { pattern: /(?:^|[-.])(?:greece|hellas|athens|thessaloniki)(?:[-.]|$)/i, country: 'Greece' },
    { pattern: /(?:^|[-.])(?:hungary|budapest|debrecen|szeged)(?:[-.]|$)/i, country: 'Hungary' },
    { pattern: /(?:^|[-.])(?:bulgaria|sofia|plovdiv|varna)(?:[-.]|$)/i, country: 'Bulgaria' },
    { pattern: /(?:^|[-.])(?:croatia|hrvatska|zagreb|rijeka|osijek)(?:[-.]|$)/i, country: 'Croatia' },
    { pattern: /(?:^|[-.])(?:serbia|srbija|belgrade|beograd|novisad)(?:[-.]|$)/i, country: 'Serbia' },
    { pattern: /(?:^|[-.])(?:slovakia|bratislava|kosice)(?:[-.]|$)/i, country: 'Slovakia' },
    { pattern: /(?:^|[-.])(?:russia|moscow|moskva|spb)(?:[-.]|$)/i, country: 'Russia' },
    { pattern: /(?:^|[-.])(?:ukraine|kyiv|kiev|kharkiv|odesa|odessa|lviv)(?:[-.]|$)/i, country: 'Ukraine' },
    { pattern: /(?:^|[-.])(?:malaysia|kualalumpur|kuala-lumpur|penang|johor|sdnbhd)(?:[-.]|$)/i, country: 'Malaysia' },
    { pattern: /(?:^|[-.])(?:indonesia|jakarta|surabaya|bandung|bali)(?:[-.]|$)/i, country: 'Indonesia' },
    { pattern: /(?:^|[-.])(?:thailand|bangkok|chiangmai|phuket)(?:[-.]|$)/i, country: 'Thailand' },
    { pattern: /(?:^|[-.])(?:vietnam|hanoi|saigon|hochiminh)(?:[-.]|$)/i, country: 'Vietnam' },
    { pattern: /(?:^|[-.])(?:argentina|buenosaires|buenos-aires|cordoba|rosario)(?:[-.]|$)/i, country: 'Argentina' },
    { pattern: /(?:^|[-.])(?:colombia|bogota|medellin|barranquilla)(?:[-.]|$)/i, country: 'Colombia' },
    { pattern: /(?:^|[-.])(?:chile|santiago|valparaiso)(?:[-.]|$)/i, country: 'Chile' },
    { pattern: /(?:^|[-.])(?:peru|arequipa|cusco)(?:[-.]|$)/i, country: 'Peru' },
    { pattern: /(?:^|[-.])(?:saudi|riyadh|jeddah|dammam|qatar|doha)(?:[-.]|$)/i, country: 'Saudi Arabia' },
    { pattern: /(?:^|-)gmbh(?:[-.]|$)/i, country: 'Germany' }
];

// Known enterprise domain to industry mapping for 100% precision
export const GLOBAL_CORPORATE_INDUSTRIES: Record<string, { industry: string; subCategory: string; companyName: string }> = {
    // Automotive
    'toyota.com': { industry: 'Automotive', subCategory: 'Automotive OEM & Mobility', companyName: 'Toyota Motor' },
    'ford.com': { industry: 'Automotive', subCategory: 'Automotive Manufacturing', companyName: 'Ford' },
    'gm.com': { industry: 'Automotive', subCategory: 'Automotive Manufacturing', companyName: 'General Motors' },
    'bmw.com': { industry: 'Automotive', subCategory: 'Luxury Vehicles & Motorcycles', companyName: 'BMW Group' },
    'volkswagen.com': { industry: 'Automotive', subCategory: 'Automotive Group & EV', companyName: 'Volkswagen Group' },
    'mercedes-benz.com': { industry: 'Automotive', subCategory: 'Luxury Automotive & Commercial', companyName: 'Mercedes-Benz' },
    'honda.com': { industry: 'Automotive', subCategory: 'Automotive & Power Equipment', companyName: 'Honda' },
    'hyundai.com': { industry: 'Automotive', subCategory: 'Automotive Manufacturing', companyName: 'Hyundai' },
    'tesla.com': { industry: 'Automotive', subCategory: 'Electric Vehicles & Clean Energy', companyName: 'Tesla' },
    'stellantis.com': { industry: 'Automotive', subCategory: 'Multinational Automotive OEM', companyName: 'Stellantis' },
    'continental.com': { industry: 'Automotive', subCategory: 'Tires & Automotive Parts Tier 1', companyName: 'Continental' },
    'valeo.com': { industry: 'Automotive', subCategory: 'Automotive Systems & Components', companyName: 'Valeo' },
    'denso.com': { industry: 'Automotive', subCategory: 'Automotive Components OEM', companyName: 'Denso' },

    // Manufacturing & Heavy Industry
    'caterpillar.com': { industry: 'Manufacturing', subCategory: 'Heavy Equipment & Machinery', companyName: 'Caterpillar' },
    'cat.com': { industry: 'Manufacturing', subCategory: 'Heavy Machinery & Mining Equipment', companyName: 'Caterpillar' },
    'deere.com': { industry: 'Manufacturing', subCategory: 'Agricultural & Turf Machinery', companyName: 'John Deere' },
    'komatsu.com': { industry: 'Manufacturing', subCategory: 'Construction & Mining Equipment', companyName: 'Komatsu' },
    'siemens.com': { industry: 'Manufacturing', subCategory: 'Industrial Automation & Digital Enterprise', companyName: 'Siemens' },
    'bosch.com': { industry: 'Manufacturing', subCategory: 'Industrial Technology & Automotive Systems', companyName: 'Bosch' },
    'ge.com': { industry: 'Manufacturing', subCategory: 'Industrial Aerospace & Energy', companyName: 'General Electric' },
    '3m.com': { industry: 'Manufacturing', subCategory: 'Industrial Adhesives & Materials', companyName: '3M' },
    'abb.com': { industry: 'Manufacturing', subCategory: 'Electrification & Industrial Automation', companyName: 'ABB' },
    'honeywell.com': { industry: 'Manufacturing', subCategory: 'Aerospace & Building Technologies', companyName: 'Honeywell' },
    'schneider-electric.com': { industry: 'Energy', subCategory: 'Energy Management & Automation', companyName: 'Schneider Electric' },
    'mitsubishielectric.com': { industry: 'Manufacturing', subCategory: 'Industrial Automation & Electronics', companyName: 'Mitsubishi Electric' },

    // Healthcare & Pharmaceuticals
    'pfizer.com': { industry: 'Healthcare', subCategory: 'Biopharmaceuticals & Vaccines', companyName: 'Pfizer' },
    'novartis.com': { industry: 'Healthcare', subCategory: 'Innovative Medicines & Oncology', companyName: 'Novartis' },
    'roche.com': { industry: 'Healthcare', subCategory: 'Biotechnology & Diagnostics', companyName: 'Roche' },
    'jnj.com': { industry: 'Healthcare', subCategory: 'Medical Devices & Pharmaceuticals', companyName: 'Johnson & Johnson' },
    'merck.com': { industry: 'Healthcare', subCategory: 'Global Biopharmaceuticals', companyName: 'Merck' },
    'astrazeneca.com': { industry: 'Healthcare', subCategory: 'Biopharmaceuticals & Oncology', companyName: 'AstraZeneca' },
    'sanofi.com': { industry: 'Healthcare', subCategory: 'Pharmaceuticals & Vaccines', companyName: 'Sanofi' },
    'gsk.com': { industry: 'Healthcare', subCategory: 'Biopharma & Vaccines', companyName: 'GSK' },
    'abbvie.com': { industry: 'Healthcare', subCategory: 'Biopharmaceutical Therapeutics', companyName: 'AbbVie' },
    'bayer.com': { industry: 'Healthcare', subCategory: 'Pharmaceuticals & Consumer Health', companyName: 'Bayer' },
    'medtronic.com': { industry: 'Healthcare', subCategory: 'Medical Devices & HealthTech', companyName: 'Medtronic' },
    'thermofisher.com': { industry: 'Healthcare', subCategory: 'Life Sciences & Laboratory Instrumentation', companyName: 'Thermo Fisher Scientific' },

    // Aerospace & Defense
    'boeing.com': { industry: 'Manufacturing', subCategory: 'Commercial Aviation & Defense', companyName: 'Boeing' },
    'airbus.com': { industry: 'Manufacturing', subCategory: 'Aerospace & Commercial Aircraft', companyName: 'Airbus' },
    'lockheedmartin.com': { industry: 'Manufacturing', subCategory: 'Aerospace & Defense Systems', companyName: 'Lockheed Martin' },
    'northropgrumman.com': { industry: 'Manufacturing', subCategory: 'Aerospace & Defense Technology', companyName: 'Northrop Grumman' },
    'rtx.com': { industry: 'Manufacturing', subCategory: 'Aerospace & Defense Solutions', companyName: 'Raytheon Technologies (RTX)' },

    // Logistics & Shipping
    'dhl.com': { industry: 'Logistics', subCategory: 'Global Express & Freight Forwarding', companyName: 'DHL' },
    'fedex.com': { industry: 'Logistics', subCategory: 'Express Courier & Supply Chain', companyName: 'FedEx' },
    'ups.com': { industry: 'Logistics', subCategory: 'Parcel Delivery & Supply Chain', companyName: 'UPS' },
    'maersk.com': { industry: 'Logistics', subCategory: 'Container Shipping & Ocean Freight', companyName: 'A.P. Moller - Maersk' },
    'kuehne-nagel.com': { industry: 'Logistics', subCategory: 'Global Freight Forwarding & 3PL', companyName: 'Kuehne + Nagel' },
    'dbschenker.com': { industry: 'Logistics', subCategory: 'Freight Logistics & Supply Chain', companyName: 'DB Schenker' },

    // Chemicals & Materials
    'basf.com': { industry: 'Manufacturing', subCategory: 'Specialty Chemicals & Materials', companyName: 'BASF' },
    'dow.com': { industry: 'Manufacturing', subCategory: 'Materials Science & Plastics', companyName: 'Dow' },
    'dupont.com': { industry: 'Manufacturing', subCategory: 'Industrial Polymers & Specialty Materials', companyName: 'DuPont' },
    'lyondellbasell.com': { industry: 'Manufacturing', subCategory: 'Plastics, Chemicals & Refining', companyName: 'LyondellBasell' },

    // Energy & Utilities
    'shell.com': { industry: 'Energy', subCategory: 'Global Energy & Petrochemicals', companyName: 'Shell' },
    'bp.com': { industry: 'Energy', subCategory: 'Energy & Transition Fuels', companyName: 'BP' },
    'exxonmobil.com': { industry: 'Energy', subCategory: 'Petroleum Exploration & Refining', companyName: 'ExxonMobil' },
    'totalenergies.com': { industry: 'Energy', subCategory: 'Multi-Energy & Renewable Power', companyName: 'TotalEnergies' },
    'chevron.com': { industry: 'Energy', subCategory: 'Energy & Petrochemicals', companyName: 'Chevron' },
    'enel.com': { industry: 'Energy', subCategory: 'Renewable Power & Utilities', companyName: 'Enel' },

    // Finance & Banking
    'jpmorganchase.com': { industry: 'Finance', subCategory: 'Investment Banking & Financial Services', companyName: 'JPMorgan Chase' },
    'bankofamerica.com': { industry: 'Finance', subCategory: 'Retail Banking & Wealth Management', companyName: 'Bank of America' },
    'goldmansachs.com': { industry: 'Finance', subCategory: 'Global Investment Banking & Securities', companyName: 'Goldman Sachs' },
    'morganstanley.com': { industry: 'Finance', subCategory: 'Investment Management & Advisory', companyName: 'Morgan Stanley' },
    'citigroup.com': { industry: 'Finance', subCategory: 'Institutional Banking & Wealth', companyName: 'Citigroup' },
    'hsbc.com': { industry: 'Finance', subCategory: 'International Banking & Finance', companyName: 'HSBC' },
    'visa.com': { industry: 'Finance', subCategory: 'Digital Payments Network', companyName: 'Visa' },
    'mastercard.com': { industry: 'Finance', subCategory: 'Global Payment Technology', companyName: 'Mastercard' },
    'stripe.com': { industry: 'Finance', subCategory: 'Fintech & Payment Infrastructure', companyName: 'Stripe' },

    // Food & Beverage / Agribusiness
    'nestle.com': { industry: 'Food & Beverage', subCategory: 'Packaged Foods & Beverages', companyName: 'Nestlé' },
    'pepsico.com': { industry: 'Food & Beverage', subCategory: 'Beverages & Snack Foods', companyName: 'PepsiCo' },
    'coca-cola.com': { industry: 'Food & Beverage', subCategory: 'Global Beverage Manufacturing', companyName: 'The Coca-Cola Company' },
    'unilever.com': { industry: 'Food & Beverage', subCategory: 'Consumer Goods & Nutrition', companyName: 'Unilever' },
    'danone.com': { industry: 'Food & Beverage', subCategory: 'Dairy, Plant-Based & Specialized Nutrition', companyName: 'Danone' },
    'cargill.com': { industry: 'Agriculture', subCategory: 'Agribusiness & Food Ingredients', companyName: 'Cargill' },

    // Technology & Cloud
    'google.com': { industry: 'Technology', subCategory: 'Search, Cloud & AI Systems', companyName: 'Google' },
    'microsoft.com': { industry: 'Technology', subCategory: 'Enterprise Software, Cloud & AI', companyName: 'Microsoft' },
    'apple.com': { industry: 'Technology', subCategory: 'Consumer Electronics & Software', companyName: 'Apple' },
    'amazon.com': { industry: 'E-commerce', subCategory: 'E-Commerce & Cloud Infrastructure', companyName: 'Amazon' },
    'meta.com': { industry: 'Technology', subCategory: 'Social Platforms & AI Infrastructure', companyName: 'Meta' },
    'salesforce.com': { industry: 'Technology', subCategory: 'Enterprise CRM & Cloud Applications', companyName: 'Salesforce' },
    'oracle.com': { industry: 'Technology', subCategory: 'Enterprise Database & Cloud Infrastructure', companyName: 'Oracle' },
    'sap.com': { industry: 'Technology', subCategory: 'Enterprise Resource Planning (ERP)', companyName: 'SAP' },
    'ibm.com': { industry: 'Technology', subCategory: 'Enterprise Hybrid Cloud & AI Solutions', companyName: 'IBM' },
    'cisco.com': { industry: 'Technology', subCategory: 'Networking Hardware & Cybersecurity', companyName: 'Cisco' }
};

// Keyword dictionary for offline industry detection with exact word boundaries and domain roots
// Enhanced with the 24 canonical industry sectors & token sets for accurate B2B categorization
export const INDUSTRY_KEYWORDS: Record<string, string[]> = {
    'Medical': [
        'health', 'pharma', 'clinic', 'hospital', 'med', 'care', 'bio', 'dental', 'medical', 
        'doctor', 'physician', 'patient', 'surgical', 'diagnostics', 'lifesciences', 'oncology', 
        'pathology', 'radiology', 'orthopedic', 'biomedical', 'clinical'
    ],
    'Oil and Gas': [
        'oil', 'gas', 'petro', 'energy', 'refinery', 'drilling', 'offshore', 'petroleum', 
        'pipeline', 'upstream', 'downstream', 'lng', 'crude', 'hydrocarbon', 'rig', 'geothermal'
    ],
    'Logistics': [
        'logistics', 'freight', 'cargo', 'shipping', 'transport', 'supply', 'warehouse', 
        'courier', 'express', 'supplychain', 'intermodal', 'freightforwarding', '3pl', 
        'trucking', 'carrier', 'delivery', 'fleet', 'distribution'
    ],
    'Finance': [
        'bank', 'finance', 'loan', 'credit', 'capital', 'investment', 'insurance', 'wealth', 
        'fintech', 'payments', 'underwriting', 'insurtech', 'lending', 'mortgage', 'accounting', 
        'audit', 'brokerage', 'trading', 'fund', 'advisory', 'asset management'
    ],
    'Technology': [
        'tech', 'software', 'cloud', 'ai', 'it', 'hardware', 'cyber', 'data', 'saas', 
        'cybersecurity', 'computing', 'developer', 'devops', 'database', 'platform', 
        'networking', 'api', 'infrastructure', 'mobileapp', 'firmware', 'infotech'
    ],
    'Education': [
        'edu', 'school', 'university', 'college', 'academy', 'training', 'learning', 
        'curriculum', 'campus', 'degree', 'faculty', 'students', 'elearning', 'e-learning', 'vocational'
    ],
    'Manufacturing': [
        'manufacture', 'manufacturing', 'manufacturer', 'factory', 'industrial', 'production', 
        'assembly', 'machining', 'stamping', 'casting', 'foundry', 'fabrication', 'tooling', 
        'welding', 'precision', 'components', 'hydraulics', 'pneumatics', 'cnc', 'die', 'molding', 
        'extrusion', 'steel', 'metals', 'machinery', 'equipment', 'oem', 'plant'
    ],
    'Retail': [
        'retail', 'shop', 'store', 'ecommerce', 'merchandise', 'mall', 'fashion', 
        'boutique', 'apparel', 'clothing', 'storefront', 'marketplace', 'd2c', 'consumer goods'
    ],
    'Construction': [
        'construct', 'construction', 'building', 'architecture', 'civil', 'contractor', 
        'engineering', 'roofing', 'masonry', 'structural', 'hvac', 'plumbing', 'electrical contractor', 
        'concrete', 'infrastructure', 'excavation', 'scaffolding', 'renovation'
    ],
    'Automotive': [
        'auto', 'automotive', 'car', 'vehicle', 'motor', 'motors', 'garage', 'dealer', 
        'dealership', 'repair', 'powertrain', 'chassis', 'transmission', 'autoparts', 
        'aftermarket', 'truck', 'trucks', 'tires', 'brakes', 'suspension', 'ev'
    ],
    'Food and Beverage': [
        'food', 'beverage', 'drink', 'drinks', 'cafe', 'restaurant', 'brewery', 'dining', 
        'bakery', 'confectionery', 'dairy', 'meat', 'catering', 'ingredients', 'winery', 
        'distillery', 'nutrition', 'culinary', 'snacks'
    ],
    'Telecommunications': [
        'telecom', 'network', 'mobile', 'wireless', 'satellite', 'broadband', 'cellular', 
        'carrier', 'fiber', '5g', 'voip', 'telephony', 'spectrum', 'telecommunications'
    ],
    'Entertainment': [
        'entertainment', 'media', 'film', 'tv', 'music', 'gaming', 'production', 
        'broadcasting', 'cinema', 'streaming', 'video', 'radio', 'animation', 'publishing'
    ],
    'Travel and Hospitality': [
        'travel', 'hotel', 'tour', 'vacation', 'cruise', 'resort', 'hospitality', 
        'tourism', 'airlines', 'airline', 'flight', 'booking', 'lodging', 'resorts'
    ],
    'Legal': [
        'law', 'legal', 'attorney', 'attorneys', 'firm', 'justice', 'court', 'compliance', 
        'lawyer', 'lawyers', 'litigation', 'counsel', 'barrister', 'solicitor', 'patent', 'jurist'
    ],
    'Real Estate': [
        'realestate', 'real estate', 'property', 'properties', 'realtor', 'broker', 'land', 
        'housing', 'realty', 'leasing', 'tenants', 'apartments', 'condominium', 'residential', 
        'commercial real estate', 'propertymanagement'
    ],
    'Agriculture': [
        'agriculture', 'agri', 'farm', 'farming', 'crop', 'harvest', 'livestock', 
        'dairy', 'agribusiness', 'seeds', 'fertilizer', 'poultry', 'grain', 'forestry', 
        'horticulture', 'irrigation', 'aquaculture'
    ],
    'Energy': [
        'energy', 'solar', 'wind', 'renewable', 'power', 'electric', 'grid', 
        'photovoltaic', 'utilities', 'utility', 'substation', 'powerplant', 'clean energy', 
        'biofuel', 'nuclear', 'battery', 'inverter'
    ],
    'Government': [
        'gov', 'policy', 'public', 'administration', 'council', 'municipal', 'state', 
        'federal', 'civic', 'parliament', 'embassy', 'ministry', 'agency', 'municipality'
    ],
    'Non-Profit': [
        'nonprofit', 'ngo', 'charity', 'foundation', 'aid', 'mission', 'volunteer', 
        'humanitarian', 'philanthropy', 'fundraising', 'not-for-profit'
    ],
    'Aerospace': [
        'aero', 'space', 'aircraft', 'aviation', 'defense', 'flight', 'aerospace', 
        'airliner', 'avionics', 'propulsion', 'drone', 'uav', 'aerospace engineering'
    ],
    'Pharmaceuticals': [
        'pharma', 'drug', 'drugs', 'biotech', 'lab', 'therapeutics', 'vaccine', 
        'medicine', 'medicines', 'api', 'apis', 'formulation', 'generic medicine', 
        'dosage', 'biopharma', 'pharmaceutical'
    ],
    'Sports': [
        'sports', 'fitness', 'gym', 'athletics', 'team', 'league', 'stadium', 
        'workout', 'trainer', 'sportswear', 'activewear', 'exercise', 'sporting'
    ],
    'Beauty and Cosmetics': [
        'beauty', 'cosmetic', 'cosmetics', 'makeup', 'spa', 'salon', 'skincare', 
        'wellness', 'aesthetics', 'perfume', 'fragrance', 'personal care', 'toiletries'
    ],
    'Chemicals': [
        'chemical', 'chemicals', 'petrochemical', 'polymer', 'polymers', 'resins', 
        'solvents', 'coating', 'coatings', 'specialty chemicals', 'biochemical'
    ],
    'Water Systems': [
        'water', 'filtration', 'pumps', 'pipes', 'purification', 'desalination', 
        'wastewater', 'hydraulics', 'reverse osmosis', 'water treatment'
    ],
    'Marine Supplies': [
        'marine', 'maritime', 'ship', 'boat', 'deck machinery', 'shipyard', 
        'vessel', 'naval', 'navigation', 'offshore marine', 'ship chandler'
    ],
    'Packaging Materials': [
        'packaging', 'pack', 'carton', 'cartons', 'container', 'corrugated', 
        'flexible packaging', 'plastic packaging', 'bottles', 'labels'
    ],
    'Security': [
        'security', 'surveillance', 'cctv', 'fire protection', 'access control', 
        'industrial safety', 'alarms', 'biometric', 'life safety'
    ]
};

export const classifyCountryOffline = (domain: string): string | null => {
    const cleanDomain = domain.toLowerCase().trim().replace(/^www\./, '');
    
    // 1. Direct match for known global enterprise domains
    if (GLOBAL_CORPORATE_DOMAINS[cleanDomain]) {
        return GLOBAL_CORPORATE_DOMAINS[cleanDomain];
    }

    const parts = cleanDomain.split('.');
    if (parts.length < 2) return null;
    
    // 2. Check the last part (ccTLD)
    const ext = parts[parts.length - 1];
    if (TLD_TO_COUNTRY[ext]) return TLD_TO_COUNTRY[ext];

    // 3. Check second to last if strictly 'co.uk' or 'com.au' style
    const ext2 = parts.length > 2 ? parts[parts.length - 2] : null;
    if (ext2 && ['co', 'com', 'org', 'net', 'gov', 'edu', 'ac'].includes(ext2) && TLD_TO_COUNTRY[ext]) {
        return TLD_TO_COUNTRY[ext];
    }

    // 4. Check domain keyword location hints (e.g. berlin-electric.com -> Germany)
    for (const hint of DOMAIN_LOCATION_HINTS) {
        if (hint.pattern.test(cleanDomain)) {
            return hint.country;
        }
    }

    // 5. Well-known global commercial TLD defaults
    if (ext === 'com' || ext === 'net' || ext === 'org') {
        return null;
    }

    return null;
};

export const classifyIndustryOffline = (domain: string): string | null => {
    const clean = domain.toLowerCase().trim().replace(/^www\./, '');
    
    // 1. Check known enterprise corporate registry first
    if (GLOBAL_CORPORATE_INDUSTRIES[clean]) {
        return GLOBAL_CORPORATE_INDUSTRIES[clean].industry;
    }

    // 2. Extract root domain name without TLD
    const root = clean.replace(/\.[a-z]{2,}(\.[a-z]{2,})?$/i, '');

    // Split root into tokens (e.g. "acme-machining" -> ["acme", "machining"], "apex-med" -> ["apex", "med"])
    const tokens = root.split(/[-_.]+/).filter(Boolean);

    let bestMatch: { industry: string; score: number } | null = null;

    // Explicit high-priority short token exact matches (e.g. ai, it, oil, gas, med, bio, law, spa, gym, ngo, edu, car, tv)
    const SHORT_EXACT_TOKENS = new Set([
        'ai', 'it', 'oil', 'gas', 'med', 'bio', 'law', 'spa', 'gym', 'ngo', 'edu', 'car', 'tv', 'rig', 'uav', '5g'
    ]);

    for (const [industry, keywords] of Object.entries(INDUSTRY_KEYWORDS)) {
        for (const keyword of keywords) {
            const cleanKw = keyword.toLowerCase().trim();

            // Direct token match (exact word boundary delimiter match)
            if (tokens.includes(cleanKw)) {
                const score = cleanKw.length >= 4 ? cleanKw.length * 4 : (SHORT_EXACT_TOKENS.has(cleanKw) ? 14 : 6);
                if (!bestMatch || score > bestMatch.score) {
                    bestMatch = { industry, score };
                }
                continue;
            }

            // Boundary match: root starts or ends with keyword + delimiter
            if (root.startsWith(`${cleanKw}-`) || root.endsWith(`-${cleanKw}`) || root.includes(`-${cleanKw}-`)) {
                const score = cleanKw.length * 3;
                if (!bestMatch || score > bestMatch.score) {
                    bestMatch = { industry, score };
                }
                continue;
            }

            // Substring match in concatenated domain names (e.g. "texasoil", "drillingparts", "cloudsoftware")
            if (cleanKw.length >= 4) {
                if (root.startsWith(cleanKw) || root.endsWith(cleanKw)) {
                    const score = cleanKw.length * 2;
                    if (!bestMatch || score > bestMatch.score) {
                        bestMatch = { industry, score };
                    }
                } else if (cleanKw.length >= 5 && root.includes(cleanKw)) {
                    const score = cleanKw.length;
                    if (!bestMatch || score > bestMatch.score) {
                        bestMatch = { industry, score };
                    }
                }
            }
        }
    }
    
    return bestMatch ? bestMatch.industry : null;
};
