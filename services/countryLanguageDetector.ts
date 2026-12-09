/**
 * Country & Language Detection Engine
 * 
 * Accurately analyzes email domains, ccTLDs, country names, and returns:
 * - Country name (e.g., Germany, France, Morocco, Japan)
 * - Country Code (e.g., DE, FR, MA, JP)
 * - Standard Business Language (e.g., German, French, Japanese)
 * - Defaulting to English if international or English-speaking
 */

export interface CountryLanguageInfo {
  country: string;
  countryCode: string;
  language: string;
  isEnglishDefault: boolean;
}

// Country to official / primary B2B correspondence language mapping
export const COUNTRY_TO_LANGUAGE_MAP: Record<string, { language: string; code: string }> = {
  // Germanic
  'germany': { language: 'German', code: 'DE' },
  'deutschland': { language: 'German', code: 'DE' },
  'austria': { language: 'German', code: 'AT' },
  'österreich': { language: 'German', code: 'AT' },
  'oesterreich': { language: 'German', code: 'AT' },
  'switzerland': { language: 'German', code: 'CH' },
  'schweiz': { language: 'German', code: 'CH' },
  'suisse': { language: 'French', code: 'CH' },
  'svizzera': { language: 'Italian', code: 'CH' },
  'liechtenstein': { language: 'German', code: 'LI' },

  // Francophone (Europe, Maghreb / North Africa, West & Central Africa, Caribbean, Indian Ocean)
  'france': { language: 'French', code: 'FR' },
  'belgium': { language: 'French', code: 'BE' },
  'belgique': { language: 'French', code: 'BE' },
  'belgie': { language: 'Dutch', code: 'BE' },
  'belgië': { language: 'Dutch', code: 'BE' },
  'luxembourg': { language: 'French', code: 'LU' },
  'monaco': { language: 'French', code: 'MC' },
  'morocco': { language: 'French', code: 'MA' },
  'maroc': { language: 'French', code: 'MA' },
  'marruecos': { language: 'French', code: 'MA' },
  'kingdom of morocco': { language: 'French', code: 'MA' },
  'algeria': { language: 'French', code: 'DZ' },
  'algérie': { language: 'French', code: 'DZ' },
  'algerie': { language: 'French', code: 'DZ' },
  'tunisia': { language: 'French', code: 'TN' },
  'tunisie': { language: 'French', code: 'TN' },
  'mauritania': { language: 'French', code: 'MR' },
  'mauritanie': { language: 'French', code: 'MR' },
  'senegal': { language: 'French', code: 'SN' },
  'sénégal': { language: 'French', code: 'SN' },
  'ivory coast': { language: 'French', code: 'CI' },
  "cote d'ivoire": { language: 'French', code: 'CI' },
  "côte d'ivoire": { language: 'French', code: 'CI' },
  'cote divoire': { language: 'French', code: 'CI' },
  'cameroon': { language: 'French', code: 'CM' },
  'cameroun': { language: 'French', code: 'CM' },
  'mali': { language: 'French', code: 'ML' },
  'niger': { language: 'French', code: 'NE' },
  'burkina faso': { language: 'French', code: 'BF' },
  'benin': { language: 'French', code: 'BJ' },
  'bénin': { language: 'French', code: 'BJ' },
  'togo': { language: 'French', code: 'TG' },
  'guinea': { language: 'French', code: 'GN' },
  'guinée': { language: 'French', code: 'GN' },
  'congo': { language: 'French', code: 'CG' },
  'republic of the congo': { language: 'French', code: 'CG' },
  'democratic republic of the congo': { language: 'French', code: 'CD' },
  'dr congo': { language: 'French', code: 'CD' },
  'drc': { language: 'French', code: 'CD' },
  'gabon': { language: 'French', code: 'GA' },
  'madagascar': { language: 'French', code: 'MG' },
  'chad': { language: 'French', code: 'TD' },
  'tchad': { language: 'French', code: 'TD' },
  'burundi': { language: 'French', code: 'BI' },
  'rwanda': { language: 'French', code: 'RW' },
  'djibouti': { language: 'French', code: 'DJ' },
  'comoros': { language: 'French', code: 'KM' },
  'central african republic': { language: 'French', code: 'CF' },
  'haiti': { language: 'French', code: 'HT' },
  'haïti': { language: 'French', code: 'HT' },
  'mauritius': { language: 'French', code: 'MU' },
  'reunion': { language: 'French', code: 'RE' },
  'réunion': { language: 'French', code: 'RE' },
  'guadeloupe': { language: 'French', code: 'GP' },
  'martinique': { language: 'French', code: 'MQ' },
  'french guiana': { language: 'French', code: 'GF' },
  'french polynesia': { language: 'French', code: 'PF' },
  'new caledonia': { language: 'French', code: 'NC' },

  // Hispanophone
  'spain': { language: 'Spanish', code: 'ES' },
  'españa': { language: 'Spanish', code: 'ES' },
  'espana': { language: 'Spanish', code: 'ES' },
  'mexico': { language: 'Spanish', code: 'MX' },
  'méxico': { language: 'Spanish', code: 'MX' },
  'argentina': { language: 'Spanish', code: 'AR' },
  'colombia': { language: 'Spanish', code: 'CO' },
  'chile': { language: 'Spanish', code: 'CL' },
  'peru': { language: 'Spanish', code: 'PE' },
  'perú': { language: 'Spanish', code: 'PE' },
  'venezuela': { language: 'Spanish', code: 'VE' },
  'ecuador': { language: 'Spanish', code: 'EC' },
  'guatemala': { language: 'Spanish', code: 'GT' },
  'cuba': { language: 'Spanish', code: 'CU' },
  'bolivia': { language: 'Spanish', code: 'BO' },
  'uruguay': { language: 'Spanish', code: 'UY' },
  'paraguay': { language: 'Spanish', code: 'PY' },
  'costa rica': { language: 'Spanish', code: 'CR' },
  'panama': { language: 'Spanish', code: 'PA' },
  'panamá': { language: 'Spanish', code: 'PA' },
  'dominican republic': { language: 'Spanish', code: 'DO' },
  'república dominicana': { language: 'Spanish', code: 'DO' },
  'honduras': { language: 'Spanish', code: 'HN' },
  'el salvador': { language: 'Spanish', code: 'SV' },
  'nicaragua': { language: 'Spanish', code: 'NI' },
  'puerto rico': { language: 'Spanish', code: 'PR' },
  'equatorial guinea': { language: 'Spanish', code: 'GQ' },
  'andorra': { language: 'Catalan', code: 'AD' },

  // Italophone
  'italy': { language: 'Italian', code: 'IT' },
  'italia': { language: 'Italian', code: 'IT' },
  'san marino': { language: 'Italian', code: 'SM' },
  'vatican city': { language: 'Italian', code: 'VA' },

  // Lusophone
  'portugal': { language: 'Portuguese', code: 'PT' },
  'brazil': { language: 'Portuguese', code: 'BR' },
  'brasil': { language: 'Portuguese', code: 'BR' },
  'angola': { language: 'Portuguese', code: 'AO' },
  'mozambique': { language: 'Portuguese', code: 'MZ' },
  'moçambique': { language: 'Portuguese', code: 'MZ' },
  'cape verde': { language: 'Portuguese', code: 'CV' },
  'cabo verde': { language: 'Portuguese', code: 'CV' },
  'guinea-bissau': { language: 'Portuguese', code: 'GW' },
  'timor-leste': { language: 'Portuguese', code: 'TL' },
  'macau': { language: 'Portuguese', code: 'MO' },

  // Dutch
  'netherlands': { language: 'Dutch', code: 'NL' },
  'the netherlands': { language: 'Dutch', code: 'NL' },
  'nederland': { language: 'Dutch', code: 'NL' },
  'holland': { language: 'Dutch', code: 'NL' },
  'suriname': { language: 'Dutch', code: 'SR' },
  'aruba': { language: 'Dutch', code: 'AW' },
  'curacao': { language: 'Dutch', code: 'CW' },
  'curaçao': { language: 'Dutch', code: 'CW' },

  // Polish
  'poland': { language: 'Polish', code: 'PL' },
  'polska': { language: 'Polish', code: 'PL' },

  // Russian / Slavic / CIS
  'russia': { language: 'Russian', code: 'RU' },
  'russian federation': { language: 'Russian', code: 'RU' },
  'rossiya': { language: 'Russian', code: 'RU' },
  'ukraine': { language: 'Ukrainian', code: 'UA' },
  'belarus': { language: 'Russian', code: 'BY' },
  'kazakhstan': { language: 'Russian', code: 'KZ' },
  'uzbekistan': { language: 'Uzbek', code: 'UZ' },
  'kyrgyzstan': { language: 'Russian', code: 'KG' },
  'tajikistan': { language: 'Tajik', code: 'TJ' },
  'turkmenistan': { language: 'Turkmen', code: 'TM' },
  'azerbaijan': { language: 'Azerbaijani', code: 'AZ' },
  'armenia': { language: 'Armenian', code: 'AM' },
  'georgia': { language: 'Georgian', code: 'GE' },

  // Nordic
  'sweden': { language: 'Swedish', code: 'SE' },
  'sverige': { language: 'Swedish', code: 'SE' },
  'norway': { language: 'Norwegian', code: 'NO' },
  'norge': { language: 'Norwegian', code: 'NO' },
  'denmark': { language: 'Danish', code: 'DK' },
  'danmark': { language: 'Danish', code: 'DK' },
  'finland': { language: 'Finnish', code: 'FI' },
  'suomi': { language: 'Finnish', code: 'FI' },
  'iceland': { language: 'Icelandic', code: 'IS' },
  'ísland': { language: 'Icelandic', code: 'IS' },

  // Central, Eastern, Baltic & Balkan Europe
  'czech republic': { language: 'Czech', code: 'CZ' },
  'czechia': { language: 'Czech', code: 'CZ' },
  'slovakia': { language: 'Slovak', code: 'SK' },
  'hungary': { language: 'Hungarian', code: 'HU' },
  'magyarország': { language: 'Hungarian', code: 'HU' },
  'romania': { language: 'Romanian', code: 'RO' },
  'românia': { language: 'Romanian', code: 'RO' },
  'moldova': { language: 'Romanian', code: 'MD' },
  'bulgaria': { language: 'Bulgarian', code: 'BG' },
  'greece': { language: 'Greek', code: 'GR' },
  'hellas': { language: 'Greek', code: 'GR' },
  'cyprus': { language: 'Greek', code: 'CY' },
  'croatia': { language: 'Croatian', code: 'HR' },
  'hrvatska': { language: 'Croatian', code: 'HR' },
  'serbia': { language: 'Serbian', code: 'RS' },
  'srbija': { language: 'Serbian', code: 'RS' },
  'montenegro': { language: 'Serbian', code: 'ME' },
  'bosnia and herzegovina': { language: 'Bosnian', code: 'BA' },
  'bosnia': { language: 'Bosnian', code: 'BA' },
  'slovenia': { language: 'Slovenian', code: 'SI' },
  'slovenija': { language: 'Slovenian', code: 'SI' },
  'north macedonia': { language: 'Macedonian', code: 'MK' },
  'macedonia': { language: 'Macedonian', code: 'MK' },
  'albania': { language: 'Albanian', code: 'AL' },
  'kosovo': { language: 'Albanian', code: 'XK' },
  'estonia': { language: 'Estonian', code: 'EE' },
  'eesti': { language: 'Estonian', code: 'EE' },
  'latvia': { language: 'Latvian', code: 'LV' },
  'latvija': { language: 'Latvian', code: 'LV' },
  'lithuania': { language: 'Lithuanian', code: 'LT' },
  'lietuva': { language: 'Lithuanian', code: 'LT' },

  // Asian
  'china': { language: 'Chinese', code: 'CN' },
  'taiwan': { language: 'Chinese', code: 'TW' },
  'hong kong': { language: 'Chinese', code: 'HK' },
  'japan': { language: 'Japanese', code: 'JP' },
  'nippon': { language: 'Japanese', code: 'JP' },
  'south korea': { language: 'Korean', code: 'KR' },
  'republic of korea': { language: 'Korean', code: 'KR' },
  'korea': { language: 'Korean', code: 'KR' },
  'vietnam': { language: 'Vietnamese', code: 'VN' },
  'viet nam': { language: 'Vietnamese', code: 'VN' },
  'thailand': { language: 'Thai', code: 'TH' },
  'indonesia': { language: 'Indonesian', code: 'ID' },
  'malaysia': { language: 'Malay', code: 'MY' },
  'brunei': { language: 'Malay', code: 'BN' },
  'pakistan': { language: 'Urdu', code: 'PK' },
  'bangladesh': { language: 'Bengali', code: 'BD' },
  'sri lanka': { language: 'Sinhala', code: 'LK' },
  'nepal': { language: 'Nepali', code: 'NP' },
  'cambodia': { language: 'Khmer', code: 'KH' },
  'laos': { language: 'Lao', code: 'LA' },
  'myanmar': { language: 'Burmese', code: 'MM' },
  'mongolia': { language: 'Mongolian', code: 'MN' },
  'turkey': { language: 'Turkish', code: 'TR' },
  'türkiye': { language: 'Turkish', code: 'TR' },
  'turkiye': { language: 'Turkish', code: 'TR' },
  'iran': { language: 'Persian', code: 'IR' },
  'afghanistan': { language: 'Persian', code: 'AF' },

  // Middle East / Arabic
  'saudi arabia': { language: 'Arabic', code: 'SA' },
  'uae': { language: 'Arabic', code: 'AE' },
  'united arab emirates': { language: 'Arabic', code: 'AE' },
  'egypt': { language: 'Arabic', code: 'EG' },
  'qatar': { language: 'Arabic', code: 'QA' },
  'kuwait': { language: 'Arabic', code: 'KW' },
  'oman': { language: 'Arabic', code: 'OM' },
  'bahrain': { language: 'Arabic', code: 'BH' },
  'jordan': { language: 'Arabic', code: 'JO' },
  'lebanon': { language: 'Arabic', code: 'LB' },
  'liban': { language: 'French', code: 'LB' },
  'iraq': { language: 'Arabic', code: 'IQ' },
  'syria': { language: 'Arabic', code: 'SY' },
  'yemen': { language: 'Arabic', code: 'YE' },
  'libya': { language: 'Arabic', code: 'LY' },
  'sudan': { language: 'Arabic', code: 'SD' },
  'palestine': { language: 'Arabic', code: 'PS' },
  'israel': { language: 'Hebrew', code: 'IL' },

  // Africa (non-Francophone / non-Lusophone)
  'ethiopia': { language: 'Amharic', code: 'ET' },
  'somalia': { language: 'Somali', code: 'SO' },
  'tanzania': { language: 'Swahili', code: 'TZ' },

  // English-speaking
  'united states': { language: 'English', code: 'US' },
  'usa': { language: 'English', code: 'US' },
  'united kingdom': { language: 'English', code: 'GB' },
  'uk': { language: 'English', code: 'GB' },
  'great britain': { language: 'English', code: 'GB' },
  'england': { language: 'English', code: 'GB' },
  'scotland': { language: 'English', code: 'GB' },
  'wales': { language: 'English', code: 'GB' },
  'canada': { language: 'English', code: 'CA' },
  'australia': { language: 'English', code: 'AU' },
  'new zealand': { language: 'English', code: 'NZ' },
  'ireland': { language: 'English', code: 'IE' },
  'singapore': { language: 'English', code: 'SG' },
  'india': { language: 'English', code: 'IN' },
  'philippines': { language: 'English', code: 'PH' },
  'south africa': { language: 'English', code: 'ZA' },
  'nigeria': { language: 'English', code: 'NG' },
  'kenya': { language: 'English', code: 'KE' },
  'ghana': { language: 'English', code: 'GH' },
  'uganda': { language: 'English', code: 'UG' },
  'zimbabwe': { language: 'English', code: 'ZW' },
  'namibia': { language: 'English', code: 'NA' },
  'botswana': { language: 'English', code: 'BW' },
  'zambia': { language: 'English', code: 'ZM' },
  'malawi': { language: 'English', code: 'MW' },
  'malta': { language: 'English', code: 'MT' },
  'jamaica': { language: 'English', code: 'JM' },
  'trinidad and tobago': { language: 'English', code: 'TT' },
  'belize': { language: 'English', code: 'BZ' }
};

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SORTED_COUNTRY_ENTRIES = Object.entries(COUNTRY_TO_LANGUAGE_MAP).sort(
  (a, b) => b[0].length - a[0].length
);

/// Registry of specific popular international email providers and their languages
export const SPECIFIC_DOMAIN_LANGUAGE_MAP: Record<string, { country: string; code: string; language: string }> = {
  // Germany / Austria / Switzerland
  'gmx.de': { country: 'Germany', code: 'DE', language: 'German' },
  'gmx.net': { country: 'Germany', code: 'DE', language: 'German' },
  'gmx.at': { country: 'Austria', code: 'AT', language: 'German' },
  'gmx.ch': { country: 'Switzerland', code: 'CH', language: 'German' },
  'web.de': { country: 'Germany', code: 'DE', language: 'German' },
  't-online.de': { country: 'Germany', code: 'DE', language: 'German' },
  'freenet.de': { country: 'Germany', code: 'DE', language: 'German' },
  'posteo.de': { country: 'Germany', code: 'DE', language: 'German' },
  'arcor.de': { country: 'Germany', code: 'DE', language: 'German' },
  'yahoo.de': { country: 'Germany', code: 'DE', language: 'German' },
  'live.de': { country: 'Germany', code: 'DE', language: 'German' },
  'hotmail.de': { country: 'Germany', code: 'DE', language: 'German' },
  'outlook.de': { country: 'Germany', code: 'DE', language: 'German' },
  'bluewin.ch': { country: 'Switzerland', code: 'CH', language: 'German' },

  // France / Morocco / Francophone
  'orange.fr': { country: 'France', code: 'FR', language: 'French' },
  'free.fr': { country: 'France', code: 'FR', language: 'French' },
  'sfr.fr': { country: 'France', code: 'FR', language: 'French' },
  'laposte.net': { country: 'France', code: 'FR', language: 'French' },
  'bbox.fr': { country: 'France', code: 'FR', language: 'French' },
  'wanadoo.fr': { country: 'France', code: 'FR', language: 'French' },
  'neuf.fr': { country: 'France', code: 'FR', language: 'French' },
  'yahoo.fr': { country: 'France', code: 'FR', language: 'French' },
  'hotmail.fr': { country: 'France', code: 'FR', language: 'French' },
  'live.fr': { country: 'France', code: 'FR', language: 'French' },
  'outlook.fr': { country: 'France', code: 'FR', language: 'French' },
  'menara.ma': { country: 'Morocco', code: 'MA', language: 'French' },
  'iam.ma': { country: 'Morocco', code: 'MA', language: 'French' },
  'wanadoo.ma': { country: 'Morocco', code: 'MA', language: 'French' },
  'topnet.tn': { country: 'Tunisia', code: 'TN', language: 'French' },
  'gnet.tn': { country: 'Tunisia', code: 'TN', language: 'French' },
  'djaweb.dz': { country: 'Algeria', code: 'DZ', language: 'French' },
  'skynet.be': { country: 'Belgium', code: 'BE', language: 'French' },

  // Italy
  'libero.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'virgilio.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'tim.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'alice.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'tiscali.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'fastwebnet.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'yahoo.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'hotmail.it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'live.it': { country: 'Italy', code: 'IT', language: 'Italian' },

  // Spain / Hispanophone
  'terra.es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'telefonica.es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'movistar.es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'ya.com': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'yahoo.es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'hotmail.es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'outlook.es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'yahoo.com.mx': { country: 'Mexico', code: 'MX', language: 'Spanish' },

  // Russia / CIS
  'yandex.ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'yandex.com': { country: 'Russia', code: 'RU', language: 'Russian' },
  'ya.ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'mail.ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'rambler.ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'inbox.ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'bk.ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'list.ru': { country: 'Russia', code: 'RU', language: 'Russian' },

  // Poland
  'wp.pl': { country: 'Poland', code: 'PL', language: 'Polish' },
  'onet.pl': { country: 'Poland', code: 'PL', language: 'Polish' },
  'interia.pl': { country: 'Poland', code: 'PL', language: 'Polish' },
  'o2.pl': { country: 'Poland', code: 'PL', language: 'Polish' },
  'gazeta.pl': { country: 'Poland', code: 'PL', language: 'Polish' },

  // China
  '163.com': { country: 'China', code: 'CN', language: 'Chinese' },
  '126.com': { country: 'China', code: 'CN', language: 'Chinese' },
  'qq.com': { country: 'China', code: 'CN', language: 'Chinese' },
  'sina.com': { country: 'China', code: 'CN', language: 'Chinese' },
  'sina.cn': { country: 'China', code: 'CN', language: 'Chinese' },
  'sohu.com': { country: 'China', code: 'CN', language: 'Chinese' },

  // Japan
  'yahoo.co.jp': { country: 'Japan', code: 'JP', language: 'Japanese' },

  // Korea
  'naver.com': { country: 'South Korea', code: 'KR', language: 'Korean' },
  'daum.net': { country: 'South Korea', code: 'KR', language: 'Korean' },
  'hanmail.net': { country: 'South Korea', code: 'KR', language: 'Korean' },

  // Brazil / Portugal
  'uol.com.br': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'bol.com.br': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'terra.com.br': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'ig.com.br': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'globo.com': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'yahoo.com.br': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'sapo.pt': { country: 'Portugal', code: 'PT', language: 'Portuguese' },
  'clix.pt': { country: 'Portugal', code: 'PT', language: 'Portuguese' },

  // Netherlands / Belgium (Dutch)
  'ziggo.nl': { country: 'Netherlands', code: 'NL', language: 'Dutch' },
  'kpnmail.nl': { country: 'Netherlands', code: 'NL', language: 'Dutch' },
  'planet.nl': { country: 'Netherlands', code: 'NL', language: 'Dutch' },
  'hetnet.nl': { country: 'Netherlands', code: 'NL', language: 'Dutch' },
  'xs4all.nl': { country: 'Netherlands', code: 'NL', language: 'Dutch' },
  'telenet.be': { country: 'Belgium', code: 'BE', language: 'Dutch' },

  // Czech / Slovakia / Hungary / Balkans
  'seznam.cz': { country: 'Czech Republic', code: 'CZ', language: 'Czech' },
  'centrum.cz': { country: 'Czech Republic', code: 'CZ', language: 'Czech' },
  'azet.sk': { country: 'Slovakia', code: 'SK', language: 'Slovak' },
  'freemail.hu': { country: 'Hungary', code: 'HU', language: 'Hungarian' },
  'abv.bg': { country: 'Bulgaria', code: 'BG', language: 'Bulgarian' },

  // Turkey
  'mynet.com': { country: 'Turkey', code: 'TR', language: 'Turkish' },

  // Middle East
  'emirates.net.ae': { country: 'United Arab Emirates', code: 'AE', language: 'Arabic' },
  'eim.ae': { country: 'United Arab Emirates', code: 'AE', language: 'Arabic' }
};

// Registry of ccTLDs and associated business languages
export const CCTLD_LANGUAGE_MAP: Record<string, { country: string; code: string; language: string }> = {
  // Western, Central & Southern Europe
  'de': { country: 'Germany', code: 'DE', language: 'German' },
  'at': { country: 'Austria', code: 'AT', language: 'German' },
  'ch': { country: 'Switzerland', code: 'CH', language: 'German' },
  'li': { country: 'Liechtenstein', code: 'LI', language: 'German' },
  'fr': { country: 'France', code: 'FR', language: 'French' },
  'mc': { country: 'Monaco', code: 'MC', language: 'French' },
  'ad': { country: 'Andorra', code: 'AD', language: 'Catalan' },
  'es': { country: 'Spain', code: 'ES', language: 'Spanish' },
  'it': { country: 'Italy', code: 'IT', language: 'Italian' },
  'sm': { country: 'San Marino', code: 'SM', language: 'Italian' },
  'nl': { country: 'Netherlands', code: 'NL', language: 'Dutch' },
  'be': { country: 'Belgium', code: 'BE', language: 'French' },
  'lu': { country: 'Luxembourg', code: 'LU', language: 'French' },
  'pt': { country: 'Portugal', code: 'PT', language: 'Portuguese' },
  'pl': { country: 'Poland', code: 'PL', language: 'Polish' },
  'cz': { country: 'Czech Republic', code: 'CZ', language: 'Czech' },
  'sk': { country: 'Slovakia', code: 'SK', language: 'Slovak' },
  'hu': { country: 'Hungary', code: 'HU', language: 'Hungarian' },
  'ro': { country: 'Romania', code: 'RO', language: 'Romanian' },
  'md': { country: 'Moldova', code: 'MD', language: 'Romanian' },
  'bg': { country: 'Bulgaria', code: 'BG', language: 'Bulgarian' },
  'gr': { country: 'Greece', code: 'GR', language: 'Greek' },
  'cy': { country: 'Cyprus', code: 'CY', language: 'Greek' },
  'hr': { country: 'Croatia', code: 'HR', language: 'Croatian' },
  'rs': { country: 'Serbia', code: 'RS', language: 'Serbian' },
  'me': { country: 'Montenegro', code: 'ME', language: 'Serbian' },
  'ba': { country: 'Bosnia and Herzegovina', code: 'BA', language: 'Bosnian' },
  'si': { country: 'Slovenia', code: 'SI', language: 'Slovenian' },
  'mk': { country: 'North Macedonia', code: 'MK', language: 'Macedonian' },
  'al': { country: 'Albania', code: 'AL', language: 'Albanian' },
  'ee': { country: 'Estonia', code: 'EE', language: 'Estonian' },
  'lv': { country: 'Latvia', code: 'LV', language: 'Latvian' },
  'lt': { country: 'Lithuania', code: 'LT', language: 'Lithuanian' },

  // Nordics
  'se': { country: 'Sweden', code: 'SE', language: 'Swedish' },
  'no': { country: 'Norway', code: 'NO', language: 'Norwegian' },
  'dk': { country: 'Denmark', code: 'DK', language: 'Danish' },
  'fi': { country: 'Finland', code: 'FI', language: 'Finnish' },
  'is': { country: 'Iceland', code: 'IS', language: 'Icelandic' },

  // Americas & Lusophone / Dutch territories
  'br': { country: 'Brazil', code: 'BR', language: 'Portuguese' },
  'ao': { country: 'Angola', code: 'AO', language: 'Portuguese' },
  'mz': { country: 'Mozambique', code: 'MZ', language: 'Portuguese' },
  'cv': { country: 'Cape Verde', code: 'CV', language: 'Portuguese' },
  'gw': { country: 'Guinea-Bissau', code: 'GW', language: 'Portuguese' },
  'tl': { country: 'Timor-Leste', code: 'TL', language: 'Portuguese' },
  'mo': { country: 'Macau', code: 'MO', language: 'Portuguese' },
  'mx': { country: 'Mexico', code: 'MX', language: 'Spanish' },
  'ar': { country: 'Argentina', code: 'AR', language: 'Spanish' },
  'cl': { country: 'Chile', code: 'CL', language: 'Spanish' },
  'co': { country: 'Colombia', code: 'CO', language: 'Spanish' },
  'pe': { country: 'Peru', code: 'PE', language: 'Spanish' },
  'uy': { country: 'Uruguay', code: 'UY', language: 'Spanish' },
  've': { country: 'Venezuela', code: 'VE', language: 'Spanish' },
  'ec': { country: 'Ecuador', code: 'EC', language: 'Spanish' },
  'cr': { country: 'Costa Rica', code: 'CR', language: 'Spanish' },
  'pa': { country: 'Panama', code: 'PA', language: 'Spanish' },
  'gt': { country: 'Guatemala', code: 'GT', language: 'Spanish' },
  'bo': { country: 'Bolivia', code: 'BO', language: 'Spanish' },
  'py': { country: 'Paraguay', code: 'PY', language: 'Spanish' },
  'cu': { country: 'Cuba', code: 'CU', language: 'Spanish' },
  'do': { country: 'Dominican Republic', code: 'DO', language: 'Spanish' },
  'hn': { country: 'Honduras', code: 'HN', language: 'Spanish' },
  'sv': { country: 'El Salvador', code: 'SV', language: 'Spanish' },
  'ni': { country: 'Nicaragua', code: 'NI', language: 'Spanish' },
  'pr': { country: 'Puerto Rico', code: 'PR', language: 'Spanish' },
  'gq': { country: 'Equatorial Guinea', code: 'GQ', language: 'Spanish' },
  'sr': { country: 'Suriname', code: 'SR', language: 'Dutch' },
  'aw': { country: 'Aruba', code: 'AW', language: 'Dutch' },
  'cw': { country: 'Curaçao', code: 'CW', language: 'Dutch' },

  // Francophone Africa / Caribbean / Indian Ocean
  'ma': { country: 'Morocco', code: 'MA', language: 'French' },
  'dz': { country: 'Algeria', code: 'DZ', language: 'French' },
  'tn': { country: 'Tunisia', code: 'TN', language: 'French' },
  'mr': { country: 'Mauritania', code: 'MR', language: 'French' },
  'sn': { country: 'Senegal', code: 'SN', language: 'French' },
  'ci': { country: 'Ivory Coast', code: 'CI', language: 'French' },
  'cm': { country: 'Cameroon', code: 'CM', language: 'French' },
  'ml': { country: 'Mali', code: 'ML', language: 'French' },
  'ne': { country: 'Niger', code: 'NE', language: 'French' },
  'bf': { country: 'Burkina Faso', code: 'BF', language: 'French' },
  'bj': { country: 'Benin', code: 'BJ', language: 'French' },
  'tg': { country: 'Togo', code: 'TG', language: 'French' },
  'gn': { country: 'Guinea', code: 'GN', language: 'French' },
  'cg': { country: 'Congo', code: 'CG', language: 'French' },
  'cd': { country: 'DR Congo', code: 'CD', language: 'French' },
  'ga': { country: 'Gabon', code: 'GA', language: 'French' },
  'mg': { country: 'Madagascar', code: 'MG', language: 'French' },
  'td': { country: 'Chad', code: 'TD', language: 'French' },
  'bi': { country: 'Burundi', code: 'BI', language: 'French' },
  'rw': { country: 'Rwanda', code: 'RW', language: 'French' },
  'dj': { country: 'Djibouti', code: 'DJ', language: 'French' },
  'km': { country: 'Comoros', code: 'KM', language: 'French' },
  'cf': { country: 'Central African Republic', code: 'CF', language: 'French' },
  'ht': { country: 'Haiti', code: 'HT', language: 'French' },
  'mu': { country: 'Mauritius', code: 'MU', language: 'French' },
  're': { country: 'Réunion', code: 'RE', language: 'French' },
  'gp': { country: 'Guadeloupe', code: 'GP', language: 'French' },
  'mq': { country: 'Martinique', code: 'MQ', language: 'French' },
  'gf': { country: 'French Guiana', code: 'GF', language: 'French' },
  'pf': { country: 'French Polynesia', code: 'PF', language: 'French' },
  'nc': { country: 'New Caledonia', code: 'NC', language: 'French' },

  // Asia / CIS / Middle East / Others
  'jp': { country: 'Japan', code: 'JP', language: 'Japanese' },
  'kr': { country: 'South Korea', code: 'KR', language: 'Korean' },
  'cn': { country: 'China', code: 'CN', language: 'Chinese' },
  'tw': { country: 'Taiwan', code: 'TW', language: 'Chinese' },
  'hk': { country: 'Hong Kong', code: 'HK', language: 'Chinese' },
  'vn': { country: 'Vietnam', code: 'VN', language: 'Vietnamese' },
  'th': { country: 'Thailand', code: 'TH', language: 'Thai' },
  'id': { country: 'Indonesia', code: 'ID', language: 'Indonesian' },
  'my': { country: 'Malaysia', code: 'MY', language: 'Malay' },
  'bn': { country: 'Brunei', code: 'BN', language: 'Malay' },
  'pk': { country: 'Pakistan', code: 'PK', language: 'Urdu' },
  'bd': { country: 'Bangladesh', code: 'BD', language: 'Bengali' },
  'lk': { country: 'Sri Lanka', code: 'LK', language: 'Sinhala' },
  'np': { country: 'Nepal', code: 'NP', language: 'Nepali' },
  'kh': { country: 'Cambodia', code: 'KH', language: 'Khmer' },
  'la': { country: 'Laos', code: 'LA', language: 'Lao' },
  'mm': { country: 'Myanmar', code: 'MM', language: 'Burmese' },
  'mn': { country: 'Mongolia', code: 'MN', language: 'Mongolian' },
  'tr': { country: 'Turkey', code: 'TR', language: 'Turkish' },
  'ru': { country: 'Russia', code: 'RU', language: 'Russian' },
  'ua': { country: 'Ukraine', code: 'UA', language: 'Ukrainian' },
  'by': { country: 'Belarus', code: 'BY', language: 'Russian' },
  'kz': { country: 'Kazakhstan', code: 'KZ', language: 'Russian' },
  'uz': { country: 'Uzbekistan', code: 'UZ', language: 'Uzbek' },
  'kg': { country: 'Kyrgyzstan', code: 'KG', language: 'Russian' },
  'tj': { country: 'Tajikistan', code: 'TJ', language: 'Tajik' },
  'tm': { country: 'Turkmenistan', code: 'TM', language: 'Turkmen' },
  'az': { country: 'Azerbaijan', code: 'AZ', language: 'Azerbaijani' },
  'am': { country: 'Armenia', code: 'AM', language: 'Armenian' },
  'ge': { country: 'Georgia', code: 'GE', language: 'Georgian' },
  'ir': { country: 'Iran', code: 'IR', language: 'Persian' },
  'af': { country: 'Afghanistan', code: 'AF', language: 'Persian' },
  'ae': { country: 'United Arab Emirates', code: 'AE', language: 'Arabic' },
  'sa': { country: 'Saudi Arabia', code: 'SA', language: 'Arabic' },
  'eg': { country: 'Egypt', code: 'EG', language: 'Arabic' },
  'qa': { country: 'Qatar', code: 'QA', language: 'Arabic' },
  'kw': { country: 'Kuwait', code: 'KW', language: 'Arabic' },
  'om': { country: 'Oman', code: 'OM', language: 'Arabic' },
  'bh': { country: 'Bahrain', code: 'BH', language: 'Arabic' },
  'jo': { country: 'Jordan', code: 'JO', language: 'Arabic' },
  'lb': { country: 'Lebanon', code: 'LB', language: 'Arabic' },
  'iq': { country: 'Iraq', code: 'IQ', language: 'Arabic' },
  'sy': { country: 'Syria', code: 'SY', language: 'Arabic' },
  'ye': { country: 'Yemen', code: 'YE', language: 'Arabic' },
  'ly': { country: 'Libya', code: 'LY', language: 'Arabic' },
  'sd': { country: 'Sudan', code: 'SD', language: 'Arabic' },
  'ps': { country: 'Palestine', code: 'PS', language: 'Arabic' },
  'il': { country: 'Israel', code: 'IL', language: 'Hebrew' },
  'et': { country: 'Ethiopia', code: 'ET', language: 'Amharic' },
  'so': { country: 'Somalia', code: 'SO', language: 'Somali' },
  'tz': { country: 'Tanzania', code: 'TZ', language: 'Swahili' },

  // English-speaking
  'uk': { country: 'United Kingdom', code: 'GB', language: 'English' },
  'gb': { country: 'United Kingdom', code: 'GB', language: 'English' },
  'us': { country: 'United States', code: 'US', language: 'English' },
  'ca': { country: 'Canada', code: 'CA', language: 'English' },
  'au': { country: 'Australia', code: 'AU', language: 'English' },
  'nz': { country: 'New Zealand', code: 'NZ', language: 'English' },
  'ie': { country: 'Ireland', code: 'IE', language: 'English' },
  'za': { country: 'South Africa', code: 'ZA', language: 'English' },
  'sg': { country: 'Singapore', code: 'SG', language: 'English' },
  'in': { country: 'India', code: 'IN', language: 'English' },
  'ph': { country: 'Philippines', code: 'PH', language: 'English' },
  'ng': { country: 'Nigeria', code: 'NG', language: 'English' },
  'ke': { country: 'Kenya', code: 'KE', language: 'English' },
  'gh': { country: 'Ghana', code: 'GH', language: 'English' },
  'ug': { country: 'Uganda', code: 'UG', language: 'English' },
  'zw': { country: 'Zimbabwe', code: 'ZW', language: 'English' },
  'na': { country: 'Namibia', code: 'NA', language: 'English' },
  'bw': { country: 'Botswana', code: 'BW', language: 'English' },
  'zm': { country: 'Zambia', code: 'ZM', language: 'English' },
  'mw': { country: 'Malawi', code: 'MW', language: 'English' },
  'mt': { country: 'Malta', code: 'MT', language: 'English' },
  'jm': { country: 'Jamaica', code: 'JM', language: 'English' },
  'tt': { country: 'Trinidad and Tobago', code: 'TT', language: 'English' },
  'bz': { country: 'Belize', code: 'BZ', language: 'English' }
};

function resolveCountryEntry(countryName?: string): { country?: string; language: string; code: string } | null {
  if (!countryName) return null;
  const cleaned = countryName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
  if (!cleaned) return null;

  if (COUNTRY_TO_LANGUAGE_MAP[cleaned]) {
    return COUNTRY_TO_LANGUAGE_MAP[cleaned];
  }

  // Exact 2-letter ISO code lookup (e.g. "MA", "FR", "DE", "GB")
  if (/^[a-z]{2}$/.test(cleaned) && CCTLD_LANGUAGE_MAP[cleaned]) {
    return CCTLD_LANGUAGE_MAP[cleaned];
  }

  // Whole-word / boundary match ordered longest-key-first so e.g. "Nigeria" never matches "Niger"
  for (const [key, val] of SORTED_COUNTRY_ENTRIES) {
    if (key.length < 3) continue;
    const re = new RegExp(`(?:^|\\b)${escapeRegExp(key)}(?:\\b|$)`, 'i');
    if (re.test(cleaned)) {
      return val;
    }
  }
  return null;
}

export function getLanguageForCountry(countryName?: string): string | null {
  const entry = resolveCountryEntry(countryName);
  return entry ? entry.language : null;
}

/**
 * Extracts country and language from an email address or domain, with optional country hint.
 * Defaults cleanly to English only when international or genuinely English-speaking.
 */
export function detectCountryAndLanguage(emailOrDomain: string, countryHint?: string): CountryLanguageInfo {
  // If country hint provided, resolve language from country name or ISO code
  if (
    countryHint &&
    countryHint !== 'N/A' &&
    countryHint !== 'International' &&
    countryHint !== 'Global / International' &&
    countryHint !== 'Unknown'
  ) {
    const entry = resolveCountryEntry(countryHint);
    if (entry) {
      return {
        country: entry.country || countryHint,
        countryCode: entry.code,
        language: entry.language,
        isEnglishDefault: entry.language === 'English'
      };
    }
  }

  if (!emailOrDomain) {
    return {
      country: countryHint || 'International',
      countryCode: 'GLOBAL',
      language: 'English',
      isEnglishDefault: true
    };
  }

  const clean = emailOrDomain.toLowerCase().trim();
  const domain = clean.includes('@') ? clean.split('@')[1] : clean;

  // Check specific domain matches first (e.g. menara.ma, gmx.de, orange.fr, libero.it, 163.com, etc.)
  if (SPECIFIC_DOMAIN_LANGUAGE_MAP[domain]) {
    const match = SPECIFIC_DOMAIN_LANGUAGE_MAP[domain];
    return {
      country: (countryHint && countryHint !== 'International' && countryHint !== 'N/A') ? countryHint : match.country,
      countryCode: match.code,
      language: match.language,
      isEnglishDefault: match.language === 'English'
    };
  }

  const parts = domain.split('.');

  if (parts.length >= 2) {
    const lastTld = parts[parts.length - 1];
    const secondTld = parts.length >= 3 ? parts[parts.length - 2] : '';

    // Check for last TLD match (e.g. .ma, .fr, .de, .dz, .tn, .hr, .rs, etc.)
    if (CCTLD_LANGUAGE_MAP[lastTld]) {
      const match = CCTLD_LANGUAGE_MAP[lastTld];
      return {
        country: (countryHint && countryHint !== 'International' && countryHint !== 'N/A') ? countryHint : match.country,
        countryCode: match.code,
        language: match.language,
        isEnglishDefault: match.language === 'English'
      };
    }

    // Check for combined second-level TLD e.g. co.uk, com.au, co.ma, net.ma
    if (secondTld && CCTLD_LANGUAGE_MAP[secondTld]) {
      const match = CCTLD_LANGUAGE_MAP[secondTld];
      return {
        country: (countryHint && countryHint !== 'International' && countryHint !== 'N/A') ? countryHint : match.country,
        countryCode: match.code,
        language: match.language,
        isEnglishDefault: match.language === 'English'
      };
    }
  }

  // Generic / Default (e.g. .com, .org, .net, .io, .ai, .biz, .co) -> English
  return {
    country: countryHint || 'International',
    countryCode: 'GLOBAL',
    language: 'English',
    isEnglishDefault: true
  };
}
