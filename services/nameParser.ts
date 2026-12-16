/**
 * Intelligent Name Parsing, Arrangement & Domain Company Generator
 *
 * Handles:
 *  - firstname.lastname@  (e.g. anna.schmidt@ -> Anna Schmidt)
 *  - lastname.firstname@  (e.g. schmidt.anna@ -> Anna Schmidt via auto-detection or explicit 'last_first' mode)
 *  - initial.lastname@    (e.g. j.smith@ -> J. Smith, firstName: 'J.', lastName: 'Smith')
 *  - lastname.initial@    (e.g. smith.j@ -> J. Smith; anna.m@ -> Anna M.)
 *  - comma CSV names      (e.g. "Schmidt, Anna" -> Anna Schmidt)
 *  - role-based detection (e.g. info@, sales@, support@ -> empty personal name)
 *  - domain -> Company Name generation (e.g. nordic-marine-tools.de -> Nordic Marine Tools)
 */

export type NameOrderMode = 'auto' | 'first_last' | 'last_first';

export interface ParsedNameResult {
  firstName: string;
  lastName: string;
  fullName: string;
  isRoleBased?: boolean;
  detectedPattern?: 'first_last' | 'last_first' | 'initial_last' | 'first_initial' | 'single' | 'explicit' | 'role' | 'none';
}

export const GENERIC_ROLE_ACCOUNTS = new Set([
  'info', 'order', 'orders', 'sales', 'support', 'contact', 'kontakt', 'admin',
  'administrator', 'help', 'helpdesk', 'office', 'team', 'service', 'services', 'billing',
  'inquiry', 'inquiries', 'enquiry', 'enquiries', 'jobs', 'careers', 'hr', 'marketing', 'press', 'media',
  'mail', 'mailbox', 'feedback', 'general', 'account', 'accounting', 'accounts', 'hello', 'hi',
  'webmaster', 'privacy', 'security', 'legal', 'compliance', 'operations', 'dispatch', 'logistics',
  'purchasing', 'procurement', 'export', 'exports', 'import', 'imports', 'finance', 'reception',
  'customerservice', 'customercare', 'postmaster', 'noreply', 'no-reply', 'donotreply', 'root', 'abuse',
  'booking', 'bookings', 'reservations', 'shipping', 'warehouse', 'trade', 'commercial', 'ventas',
  'comercial', 'info-service', 'kundenservice', 'buchhaltung', 'einkauf', 'verkauf', 'vertrieb',
  'accueil', 'bonjour', 'commandes', 'facturation', 'amministrazione', 'vendite', 'ordini', 'biuro',
  'handlowy', 'zamowienia', 'faktury', 'ekonomi', 'kundtjanst', 'bestallning', 'shop', 'store', 'web'
]);

// Curated high-frequency international given names to distinguish lastname.firstname@ vs firstname.lastname@
const COMMON_FIRST_NAMES = new Set([
  // English / International
  'aaron', 'abigail', 'adam', 'adrian', 'aidan', 'alan', 'albert', 'alex', 'alexander', 'alexandra',
  'alexis', 'alice', 'alicia', 'alison', 'allison', 'amanda', 'amber', 'amelia', 'amy', 'andrea',
  'andrew', 'andy', 'angela', 'angelina', 'anna', 'anne', 'annie', 'anthony', 'antonio', 'arthur',
  'ashley', 'audrey', 'austin', 'barbara', 'barry', 'ben', 'benjamin', 'beth', 'betty', 'beverly',
  'bill', 'billy', 'blake', 'bob', 'bobby', 'brad', 'bradley', 'brandon', 'brenda', 'brian',
  'bridget', 'brittany', 'bruce', 'bryan', 'caleb', 'cameron', 'camilla', 'carl', 'carla', 'carlos',
  'carmen', 'carol', 'caroline', 'carolyn', 'carrie', 'catherine', 'cathy', 'chad', 'charles',
  'charlie', 'charlotte', 'cheryl', 'chloe', 'chris', 'christian', 'christina', 'christine',
  'christopher', 'cindy', 'claire', 'clara', 'claudia', 'cody', 'colin', 'connor', 'courtney',
  'craig', 'crystal', 'curtis', 'cynthia', 'dale', 'dan', 'dana', 'daniel', 'daniela', 'danielle',
  'danny', 'darren', 'dave', 'david', 'dawn', 'dean', 'debbie', 'deborah', 'debra', 'denis',
  'denise', 'dennis', 'derek', 'diana', 'diane', 'diego', 'dominic', 'dominik', 'don', 'donald',
  'donna', 'doris', 'dorothy', 'doug', 'douglas', 'dylan', 'ed', 'eddie', 'edgar', 'edward',
  'edwin', 'eileen', 'elaine', 'eleanor', 'elena', 'eli', 'elias', 'elisa', 'elisabeth', 'eliza',
  'elizabeth', 'ella', 'ellen', 'elliot', 'elliott', 'emily', 'emma', 'eric', 'erica', 'erik',
  'erika', 'erin', 'ernest', 'esther', 'ethan', 'eugene', 'eva', 'evan', 'evelyn', 'fabian',
  'felix', 'fernando', 'fiona', 'florian', 'frances', 'francis', 'francisco', 'frank', 'fred',
  'frederick', 'gabriel', 'gabriela', 'gabrielle', 'gail', 'gary', 'gavin', 'gene', 'geoff',
  'geoffrey', 'george', 'georgia', 'gerald', 'gerard', 'gina', 'glen', 'glenn', 'gloria', 'gordon',
  'grace', 'graham', 'grant', 'greg', 'gregory', 'guy', 'hannah', 'harold', 'harry', 'heather',
  'heidi', 'helen', 'helena', 'henry', 'herbert', 'holly', 'howard', 'hugh', 'hugo', 'hunter',
  'ian', 'igor', 'irene', 'iris', 'isaac', 'isabel', 'isabella', 'isabelle', 'ivan', 'jack',
  'jackie', 'jacob', 'jacqueline', 'jade', 'jake', 'james', 'jamie', 'jan', 'jane', 'janet',
  'janice', 'jared', 'jasmine', 'jason', 'javier', 'jay', 'jean', 'jeff', 'jeffrey', 'jenna',
  'jennifer', 'jenny', 'jeremy', 'jerry', 'jesse', 'jessica', 'jill', 'jim', 'jimmy', 'joan',
  'joanna', 'joanne', 'jodi', 'jody', 'joe', 'joel', 'johan', 'johann', 'johanna', 'johannes',
  'john', 'johnny', 'jon', 'jonah', 'jonas', 'jonathan', 'jordan', 'jorge', 'jose', 'josef',
  'joseph', 'josephine', 'josh', 'joshua', 'joy', 'joyce', 'juan', 'judith', 'judy', 'julia',
  'julian', 'julie', 'julien', 'justin', 'karen', 'karin', 'karina', 'karl', 'kate', 'katherine',
  'kathleen', 'kathrin', 'kathryn', 'kathy', 'katie', 'katja', 'katrin', 'kay', 'kayla', 'keith',
  'kelly', 'ken', 'kenneth', 'kerry', 'kevin', 'kim', 'kimberly', 'kirsten', 'klaus', 'kristen',
  'kristin', 'kristina', 'kurt', 'kyle', 'lance', 'lara', 'larry', 'lars', 'laura', 'lauren',
  'laurence', 'laurent', 'lawrence', 'leah', 'lena', 'leo', 'leon', 'leonard', 'leslie', 'liam',
  'lillian', 'lily', 'linda', 'lindsay', 'lisa', 'logan', 'lois', 'lori', 'louis', 'louise',
  'luca', 'lucas', 'lucia', 'lucie', 'lucy', 'ludwig', 'luis', 'luka', 'lukas', 'luke', 'lydia',
  'lynn', 'madeleine', 'madison', 'maggie', 'malcolm', 'mandy', 'manfred', 'manuel', 'marc',
  'marcel', 'marco', 'marcus', 'marek', 'margaret', 'maria', 'marian', 'marianne', 'marie',
  'marilyn', 'marina', 'mario', 'marion', 'mark', 'marko', 'markus', 'marlene', 'martha', 'martin',
  'martina', 'marvin', 'mary', 'mason', 'matteo', 'matthew', 'matthias', 'matt', 'maureen', 'max',
  'maxim', 'maxime', 'maximilian', 'megan', 'melanie', 'melissa', 'michael', 'michaela', 'michel',
  'michele', 'michelle', 'miguel', 'mike', 'milan', 'miranda', 'miriam', 'mitchell', 'mladenka',
  'mohamed', 'mohammad', 'mohammed', 'molly', 'mona', 'monica', 'monika', 'morgan', 'moritz',
  'nadia', 'nadine', 'nancy', 'naomi', 'natalia', 'natalie', 'natasha', 'nathan', 'nathaniel',
  'neil', 'nelson', 'nicholas', 'nick', 'nicola', 'nicolas', 'nicole', 'nikita', 'niklas', 'nikola',
  'nils', 'nina', 'noah', 'noel', 'nora', 'norman', 'olaf', 'oleg', 'olga', 'oliver', 'olivia',
  'olivier', 'omar', 'oscar', 'oskar', 'otto', 'owen', 'pablo', 'paige', 'pamela', 'paola', 'paolo',
  'pascal', 'pat', 'patricia', 'patrick', 'paul', 'paula', 'pauline', 'pawel', 'pedro', 'peggy',
  'penny', 'per', 'peter', 'petra', 'phil', 'philip', 'philipp', 'philippe', 'phillip', 'phyllis',
  'pierre', 'pietro', 'piotr', 'priscilla', 'rachel', 'rafael', 'rainer', 'ralf', 'ralph', 'ramon',
  'randall', 'randy', 'raphael', 'raul', 'ray', 'raymond', 'rebecca', 'regina', 'rene', 'ricardo',
  'richard', 'rick', 'ricky', 'rita', 'rob', 'robert', 'roberta', 'roberto', 'robin', 'rodney',
  'roger', 'roland', 'rolf', 'roman', 'ron', 'ronald', 'rosa', 'rose', 'rosemary', 'ross', 'roy',
  'ruben', 'rudolf', 'russell', 'ruth', 'ryan', 'sabina', 'sabine', 'sabrina', 'sally', 'sam',
  'samantha', 'samuel', 'sandra', 'sandy', 'santiago', 'sara', 'sarah', 'sascha', 'scott', 'sean',
  'sebastian', 'serge', 'sergei', 'sergey', 'sergio', 'seth', 'shane', 'shannon', 'sharon', 'shaun',
  'shawn', 'sheila', 'shelby', 'sherry', 'shirley', 'silvia', 'simon', 'simone', 'sofia', 'sonia',
  'sonja', 'sophia', 'sophie', 'stacey', 'stacy', 'stan', 'stanley', 'stefan', 'stefania',
  'stefanie', 'stella', 'stephan', 'stephane', 'stephanie', 'stephen', 'steve', 'steven', 'stewart',
  'stuart', 'sue', 'susan', 'susanne', 'suzanne', 'sven', 'sylvia', 'sylvie', 'tamara', 'tammy',
  'tania', 'tanja', 'tanya', 'tara', 'ted', 'teresa', 'terri', 'terry', 'theo', 'theodore',
  'theresa', 'thierry', 'thomas', 'tiffany', 'tim', 'timothy', 'tina', 'tobias', 'todd', 'tom',
  'tomas', 'tomasz', 'tommy', 'toni', 'tony', 'tracy', 'travis', 'trevor', 'troy', 'tyler', 'ulrich',
  'ulrike', 'ursula', 'uwe', 'valerie', 'vanessa', 'vera', 'veronica', 'veronika', 'victor',
  'victoria', 'viktor', 'viktoria', 'vincent', 'virginia', 'vivian', 'vladimir', 'volker', 'walter',
  'wanda', 'warren', 'wayne', 'wendy', 'werner', 'wesley', 'whitney', 'wilhelm', 'will', 'william',
  'willie', 'wolfgang', 'xavier', 'yves', 'yvonne', 'zachary', 'zoe', 'andreas', 'bernd', 'birgit',
  'christoph', 'dieter', 'dirk', 'frank', 'gerd', 'gerhard', 'guenter', 'gunter', 'hans', 'heiko',
  'heinz', 'helmut', 'hendrik', 'henning', 'henrik', 'holger', 'horst', 'ingo', 'jens', 'joachim',
  'joerg', 'jorg', 'juergen', 'jurgen', 'kai', 'karsten', 'kerstin', 'knut', 'lutz', 'maik', 'maren',
  'meike', 'norbert', 'peer', 'reinhard', 'siegfried', 'silke', 'thorsten', 'torsten', 'udo', 'ute',
  'alain', 'antoine', 'arnaud', 'aurelie', 'baptiste', 'benoit', 'bertrand', 'bruno', 'camille',
  'cedric', 'celine', 'christophe', 'claire', 'clement', 'corinne', 'cyril', 'damien', 'delphine',
  'didier', 'elodie', 'emilie', 'emmanuel', 'fabien', 'fabrice', 'florence', 'franck', 'francois',
  'francoise', 'frederic', 'gilles', 'guillaume', 'helene', 'herve', 'isabelle', 'jacques',
  'jerome', 'joel', 'julien', 'karine', 'laetitia', 'laurent', 'lionel', 'loic', 'luc', 'ludovic',
  'manon', 'mathieu', 'mathilde', 'matthieu', 'melanie', 'mickael', 'morgane', 'nathalie', 'nicolas',
  'olivier', 'patrice', 'philippe', 'romain', 'sandrine', 'sebastien', 'severine', 'sylvain',
  'thibault', 'valerie', 'veronique', 'vincent', 'virginie', 'yann', 'yannick',
  'alberto', 'alejandro', 'alfonso', 'alvaro', 'ana', 'andres', 'angel', 'beatriz', 'blanca',
  'cristina', 'eduardo', 'elena', 'enrique', 'esteban', 'eva', 'federico', 'felipe', 'gloria',
  'gonzalo', 'guillermo', 'hector', 'ignacio', 'ines', 'irene', 'isabel', 'jaime', 'jesus',
  'joaquin', 'jordi', 'juan', 'julia', 'laura', 'lorenzo', 'lucia', 'luis', 'manuela', 'marcos',
  'margarita', 'marta', 'mercedes', 'monica', 'nuria', 'oscar', 'pablo', 'patricia', 'paula',
  'pedro', 'pilar', 'rafael', 'ramon', 'raquel', 'ricardo', 'roberto', 'rocio', 'rodrigo', 'rosa',
  'ruben', 'salvador', 'sandra', 'sergio', 'silvia', 'sofia', 'susana', 'teresa', 'tomas', 'vicente',
  'alessandro', 'alessia', 'andrea', 'angelo', 'antonella', 'antonio', 'chiara', 'claudio',
  'cristiano', 'daniele', 'davide', 'domenico', 'elena', 'eleonora', 'elisa', 'emanuele', 'enrico',
  'fabio', 'federica', 'filippo', 'francesca', 'francesco', 'gabriele', 'gianluca', 'giorgio',
  'giovanni', 'giulia', 'giuseppe', 'ilaria', 'laura', 'leonardo', 'lorenzo', 'luca', 'luigi',
  'marco', 'massimo', 'matteo', 'maurizio', 'michele', 'nicola', 'paolo', 'pierluigi', 'pietro',
  'riccardo', 'roberto', 'salvatore', 'sara', 'sergio', 'silvia', 'simona', 'simone', 'stefano',
  'valentina', 'valerio', 'vincenzo',
  'agnieszka', 'anna', 'artur', 'bartosz', 'beata', 'dariusz', 'dorota', 'ewa', 'grzegorz', 'jacek',
  'jakub', 'janusz', 'jaroslaw', 'joanna', 'justyna', 'kamil', 'karolina', 'katarzyna', 'krzysztof',
  'lukasz', 'maciej', 'magdalena', 'malgorzata', 'marcin', 'marek', 'mariusz', 'marta', 'mateusz',
  'michal', 'monika', 'natalia', 'paulina', 'pawel', 'piotr', 'przemyslaw', 'rafal', 'robert',
  'sebastian', 'slawomir', 'sylwia', 'szymon', 'tomasz', 'wojciech', 'zbigniew',
  'anders', 'astrid', 'bengt', 'bjorn', 'bo', 'christer', 'erik', 'eva', 'fredrik', 'goran',
  'gunnar', 'gustav', 'hakan', 'hans', 'henrik', 'ingrid', 'johan', 'jonas', 'karin', 'karl',
  'kjell', 'kristina', 'lars', 'leif', 'lennart', 'linnea', 'magnus', 'maria', 'mats', 'mattias',
  'mikael', 'niklas', 'nils', 'ola', 'olle', 'oskar', 'patrik', 'per', 'peter', 'rikard', 'sara',
  'sofia', 'staffan', 'stefan', 'sten', 'stig', 'sven', 'thomas', 'tobias', 'tomas', 'ulf', 'viktor',
  'ahmed', 'ali', 'amira', 'fatima', 'hassan', 'ibrahim', 'karim', 'khaled', 'layla', 'mahmoud',
  'mehmet', 'mustafa', 'ahmet', 'ayse', 'burak', 'can', 'cem', 'deniz', 'elif', 'emre', 'fatma',
  'hakan', 'hasan', 'huseyin', 'kemal', 'levent', 'murat', 'okan', 'onur', 'ozgur', 'selim', 'serkan',
  'sinan', 'tolga', 'ugur', 'volkan', 'yusuf', 'zeynep', 'wei', 'ming', 'lei', 'yong', 'jie', 'jing',
  'kenji', 'hiroshi', 'takeshi', 'yuki', 'akira', 'daisuke', 'kazuki', 'naoki', 'satoshi', 'takashi',
  'arjun', 'amit', 'anita', 'deepak', 'manish', 'neha', 'nikhil', 'pooja', 'priya', 'rahul', 'raj',
  'rajesh', 'rakesh', 'ravi', 'rohit', 'sandeep', 'sanjay', 'sunil', 'suresh', 'vikas', 'vijay', 'vivek'
]);

const COMMON_SURNAMES = new Set([
  'smith', 'johnson', 'williams', 'brown', 'jones', 'garcia', 'miller', 'davis', 'rodriguez',
  'martinez', 'hernandez', 'lopez', 'gonzalez', 'wilson', 'anderson', 'thomas', 'taylor', 'moore',
  'jackson', 'martin', 'lee', 'perez', 'thompson', 'white', 'harris', 'sanchez', 'clark', 'ramirez',
  'lewis', 'robinson', 'walker', 'young', 'allen', 'king', 'wright', 'scott', 'torres', 'nguyen',
  'hill', 'flores', 'green', 'adams', 'nelson', 'baker', 'hall', 'rivera', 'campbell', 'mitchell',
  'carter', 'roberts', 'turner', 'phillips', 'evans', 'parker', 'edwards', 'collins', 'stewart',
  'morris', 'murphy', 'cook', 'rogers', 'morgan', 'peterson', 'cooper', 'reed', 'bailey', 'bell',
  'mueller', 'muller', 'schmidt', 'schneider', 'fischer', 'weber', 'meyer', 'wagner', 'becker',
  'schulz', 'hoffmann', 'schaefer', 'schafer', 'koch', 'bauer', 'richter', 'klein', 'wolf',
  'schroeder', 'schroder', 'neumann', 'schwarz', 'zimmermann', 'braun', 'krueger', 'kruger',
  'hofmann', 'hartmann', 'lange', 'schmitt', 'werner', 'schmitz', 'krause', 'meier', 'lehmann',
  'schulze', 'maier', 'koehler', 'kohler', 'herrmann', 'koenig', 'konig', 'walter', 'mayer', 'huber',
  'kaiser', 'fuchs', 'peters', 'lang', 'scholz', 'moeller', 'moller', 'weiss', 'jung', 'hahn',
  'bernard', 'dubois', 'durand', 'leroy', 'moreau', 'simon', 'laurent', 'lefebvre', 'michel',
  'david', 'bertrand', 'roux', 'vincent', 'fournier', 'morel', 'girard', 'andre', 'lefevre',
  'mercier', 'dupont', 'lambert', 'bonnet', 'francois', 'fontaine', 'rousseau', 'blanc', 'guerin',
  'rossi', 'russo', 'ferrari', 'esposito', 'bianchi', 'romano', 'colombo', 'ricci', 'marino',
  'greco', 'bruno', 'gallo', 'conti', 'mancini', 'costa', 'giordano', 'rizzo', 'lombardi', 'moretti',
  'nowak', 'kowalski', 'kowalska', 'wisniewski', 'wojcik', 'kowalczyk', 'kaminski', 'lewandowski',
  'zielinski', 'szymanski', 'wozniak', 'dabrowski', 'kozlowski', 'jankowski', 'mazur', 'kwiatkowski',
  'andersson', 'johansson', 'karlsson', 'nilsson', 'eriksson', 'larsson', 'olsson', 'persson',
  'svensson', 'gustafsson', 'pettersson', 'jonsson', 'jansson', 'hansson', 'bengtsson', 'lindberg',
  'hansen', 'jensen', 'nielsen', 'pedersen', 'andersen', 'christensen', 'larsen', 'sorensen',
  'jansen', 'bakker', 'visser', 'smit', 'meijer', 'boer', 'mulder', 'groot', 'bos', 'vos',
  'silva', 'santos', 'ferreira', 'pereira', 'oliveira', 'rodrigues', 'martins', 'almeida', 'sousa',
  'yilmaz', 'kaya', 'demir', 'celik', 'sahin', 'yildiz', 'yildirim', 'ozturk', 'aydin', 'ozdemir',
  'wang', 'li', 'zhang', 'liu', 'chen', 'yang', 'huang', 'zhao', 'wu', 'zhou', 'xu', 'sun', 'ma',
  'sato', 'suzuki', 'takahashi', 'tanaka', 'watanabe', 'ito', 'yamamoto', 'nakamura', 'kobayashi',
  'kim', 'park', 'choi', 'jung', 'kang', 'cho', 'yoon', 'jang', 'lim', 'han',
  'ivanov', 'smirnov', 'kuznetsov', 'popov', 'sokolov', 'lebedev', 'kozlov', 'novikov', 'morozov',
  'petrov', 'volkov', 'patel', 'sharma', 'singh', 'kumar', 'gupta', 'verma', 'mehta', 'shah'
]);

const SURNAME_SUFFIX_RE = /(?:sson|berg|stein|mann|meier|muller|mueller|schmidt|owski|ewski|inska|enska|owicz|ewicz|ovic|ović|enko|chuk|opoulos|akis|escu|eanu|etti|ini|elli|ucci|guez|quez|ndez|holm|lund|qvist|kvist|strom|ström|gren|dal|gaard|gard|sen|son)$/i;

export const FREE_WEBMAIL_DOMAINS_SET = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.fr', 'yahoo.de', 'yahoo.es',
  'yahoo.it', 'yahoo.co.jp', 'yahoo.com.br', 'yahoo.ca', 'yahoo.com.au',
  'hotmail.com', 'hotmail.co.uk', 'hotmail.fr', 'hotmail.de', 'hotmail.es', 'hotmail.it',
  'outlook.com', 'outlook.de', 'outlook.fr', 'live.com', 'live.co.uk', 'msn.com',
  'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me',
  'gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch', 'gmx.com', 'web.de', 't-online.de', 'freenet.de',
  'posteo.de', 'arcor.de', 'mail.com', 'zoho.com', 'zohomail.com', 'fastmail.com',
  'yandex.ru', 'yandex.com', 'ya.ru', 'mail.ru', 'inbox.ru', 'bk.ru', 'list.ru', 'rambler.ru',
  'qq.com', '163.com', '126.com', 'sina.com', 'sina.cn', 'sohu.com', 'naver.com', 'daum.net',
  'orange.fr', 'free.fr', 'sfr.fr', 'laposte.net', 'wanadoo.fr', 'bbox.fr',
  'libero.it', 'virgilio.it', 'alice.it', 'tiscali.it', 'tim.it', 'fastwebnet.it',
  'wp.pl', 'onet.pl', 'interia.pl', 'o2.pl', 'gazeta.pl', 'seznam.cz', 'centrum.cz',
  'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br', 'globo.com', 'ziggo.nl', 'kpnmail.nl',
  'terra.es', 'movistar.es', 'mynet.com', 'telia.com', 'comcast.net', 'verizon.net', 'att.net'
]);

const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk', 'me.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.za', 'org.za',
  'com.br', 'net.br', 'org.br', 'ind.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.ve',
  'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'or.kr', 'com.cn', 'com.tw', 'com.hk', 'com.sg', 'com.my',
  'co.in', 'net.in', 'org.in', 'co.id', 'co.th', 'com.vn', 'com.ph', 'com.tr', 'com.ua', 'com.pl',
  'co.il', 'com.sa', 'ae.org', 'com.eg', 'com.ng', 'co.ke', 'gv.at', 'co.at', 'or.at'
]);

const SUBDOMAIN_PREFIXES = new Set([
  'www', 'mail', 'webmail', 'smtp', 'mx', 'pop', 'imap', 'email', 'shop', 'store',
  'info', 'contact', 'support', 'news', 'newsletter', 'noreply', 'orders', 'sales',
  'eu', 'us', 'uk', 'de', 'fr', 'es', 'it', 'nl', 'se', 'pl', 'global', 'portal', 'app', 'my'
]);

const COMPANY_WORD_CASING: Record<string, string> = {
  gmbh: 'GmbH',
  mbh: 'mbH',
  ag: 'AG',
  kg: 'KG',
  ohg: 'OHG',
  gbr: 'GbR',
  llc: 'LLC',
  llp: 'LLP',
  inc: 'Inc.',
  ltd: 'Ltd.',
  plc: 'PLC',
  corp: 'Corp.',
  co: 'Co.',
  sa: 'S.A.',
  sas: 'SAS',
  sarl: 'SARL',
  sl: 'S.L.',
  srl: 'S.r.l.',
  spa: 'S.p.A.',
  bv: 'B.V.',
  nv: 'N.V.',
  ab: 'AB',
  as: 'AS',
  aps: 'ApS',
  oy: 'Oy',
  sro: 's.r.o.',
  kft: 'Kft.',
  zrt: 'Zrt.',
  usa: 'USA',
  uk: 'UK',
  eu: 'EU',
  uae: 'UAE',
  b2b: 'B2B',
  cnc: 'CNC',
  it: 'IT',
  hq: 'HQ',
  ai: 'AI',
  hvac: 'HVAC',
  led: 'LED',
  oem: 'OEM',
  med: 'Med',
  bio: 'Bio',
};

const GLUED_SUFFIX_WORDS = [
  'international', 'manufacturing', 'technologies', 'engineering', 'electronics',
  'industrial', 'solutions', 'logistics', 'industries', 'automotive', 'enterprise',
  'consulting', 'machinery', 'packaging', 'equipment', 'chemicals', 'materials',
  'precision', 'transport', 'shipping', 'hardware', 'software', 'services',
  'products', 'plastics', 'holdings', 'partners', 'ventures', 'networks',
  'lighting', 'security', 'pharmacy', 'medical', 'systems', 'trading', 'supply',
  'global', 'marine', 'energy', 'metals', 'design', 'studio', 'motors', 'trucks',
  'export', 'import', 'retail', 'health', 'pharma', 'agency', 'digital', 'media',
  'group', 'works', 'tools', 'steel', 'parts', 'foods', 'world', 'craft', 'tech',
  'labs', 'auto', 'corp', 'gmbh', 'sarl', 'ltd', 'inc', 'llc'
];

function formatCompanyToken(token: string): string {
  const lower = token.toLowerCase();
  if (COMPANY_WORD_CASING[lower]) return COMPANY_WORD_CASING[lower];
  if (token.length <= 2 && /^[a-z]{2}$/i.test(token)) return token.toUpperCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function extractDomainBrandRoot(emailOrDomain: string): string {
  if (!emailOrDomain) return '';
  let domain = emailOrDomain.toLowerCase().trim();
  if (domain.includes('@')) domain = domain.split('@')[1] || '';
  domain = domain.replace(/^https?:\/\//, '').split('/')[0].replace(/:\d+$/, '').trim();
  if (!domain || !domain.includes('.')) return '';
  if (FREE_WEBMAIL_DOMAINS_SET.has(domain)) return '';

  const parts = domain.split('.').filter(Boolean);
  if (parts.length < 2) return '';

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  let coreParts = MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3
    ? parts.slice(0, -2)
    : parts.slice(0, -1);

  while (coreParts.length > 1 && SUBDOMAIN_PREFIXES.has(coreParts[0])) {
    coreParts = coreParts.slice(1);
  }

  const primary = coreParts[coreParts.length - 1] || '';
  if (!primary || primary.length < 2) return '';

  const rootDomain = `${primary}.${parts.slice(coreParts.length).join('.')}`;
  if (FREE_WEBMAIL_DOMAINS_SET.has(rootDomain)) return '';
  return primary;
}

function splitDomainBrandTokens(primary: string): string[] {
  if (!primary) return [];
  const hyphenTokens = primary
    .split(/[-_]+/)
    .map((t) => t.replace(/[^a-z0-9]/gi, '').toLowerCase())
    .filter(Boolean);

  if (hyphenTokens.length >= 2) {
    return hyphenTokens;
  }

  const word = (hyphenTokens[0] || primary).toLowerCase();
  if (word.length >= 7) {
    for (const suffix of GLUED_SUFFIX_WORDS) {
      if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
        const stem = word.slice(0, word.length - suffix.length);
        if (suffix.length <= 3 && stem.length < 4) continue;
        return [stem, suffix];
      }
    }
  }
  return [word];
}

const DOMAIN_CORRESPONDENCE_STOPWORDS = new Set([
  'the', 'and', 'for', 'of', 'de', 'la', 'le', 'du', 'des', 'et', 'van', 'der', 'von', 'und',
  'inc', 'incorporated', 'ltd', 'limited', 'llc', 'corp', 'corporation', 'co', 'company',
  'gmbh', 'mbh', 'ag', 'kg', 'ohg', 'sa', 'sas', 'sarl', 'sl', 'srl', 'spa', 'bv', 'nv',
  'ab', 'as', 'aps', 'oy', 'sro', 'kft', 'zrt', 'plc', 'pty', 'pvt', 'sdn', 'bhd', 'kk', 'doo',
  'home', 'official', 'website', 'site', 'page', 'portal', 'welcome',
]);

const GENERIC_SECTOR_WORDS = new Set([
  'group', 'global', 'international', 'holdings', 'partners', 'enterprises', 'systems',
  'services', 'solutions', 'industries', 'technologies', 'tech', 'corp', 'world', 'online',
]);

/**
 * Checks whether a candidate company name genuinely corresponds to the given domain.
 * Prevents unrelated page slogans, error titles, or directory pages from replacing the company name.
 */
export function doesCompanyNameCorrespondToDomain(
  candidate: string,
  domain: string
): { matches: boolean; bonus: number } {
  const root = extractDomainBrandRoot(domain);
  if (!root || !candidate) return { matches: false, bonus: 0 };

  const domStem = root.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (domStem.length < 2) return { matches: false, bonus: 0 };

  const domTokens = splitDomainBrandTokens(root);
  const candNorm = candidate
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const rawWords = candNorm
    .split(/[^a-z0-9]+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (rawWords.length === 0) return { matches: false, bonus: 0 };

  const sigWords = rawWords.filter(
    (w) => w.length >= 2 && !DOMAIN_CORRESPONDENCE_STOPWORDS.has(w)
  );
  if (sigWords.length === 0) return { matches: false, bonus: 0 };

  const candAlpha = rawWords.join('');
  const candSigAlpha = sigWords.join('');

  // 1. Direct full domain-stem containment (e.g. "somasteel" in "Soma Steel SARL", or "interoceanmarine" in "Interocean Marine Services")
  if (domStem.length >= 3) {
    if (
      candAlpha.includes(domStem) ||
      candSigAlpha.includes(domStem) ||
      (candSigAlpha.length >= 3 && domStem.includes(candSigAlpha))
    ) {
      return { matches: true, bonus: 46 };
    }
  } else if (sigWords[0] === domStem) {
    return { matches: true, bonus: 44 };
  }

  // 2. Significant word overlap with domain stem / domain tokens
  const matchingWords = sigWords.filter((w) => {
    if (w.length < 3) return false;
    if (domStem.includes(w)) return true;
    return domTokens.some((dt) => dt.length >= 3 && (dt.includes(w) || w.includes(dt)));
  });

  if (matchingWords.length >= 2) {
    return { matches: true, bonus: 40 };
  }

  // First primary brand word matches domain stem (including prefix e.g. "somasteel" -> "Soma...")
  const firstBrand = sigWords[0];
  if (firstBrand.length >= 3 && domStem.includes(firstBrand)) {
    return { matches: true, bonus: 32 };
  }
  if (firstBrand.length >= 4 && domStem.startsWith(firstBrand.slice(0, 4))) {
    return { matches: true, bonus: 26 };
  }
  if (
    matchingWords.some(
      (w) => w.length >= 4 && !GENERIC_SECTOR_WORDS.has(w)
    )
  ) {
    return { matches: true, bonus: 28 };
  }

  // 3. Acronym / initialism match (e.g. ibm -> International Business Machines, ims -> Interocean Marine Services)
  if (domStem.length >= 2 && domStem.length <= 6 && sigWords.length >= 2) {
    const initialsAll = sigWords.map((w) => w[0]).join('');
    const initialsFirst = sigWords.slice(0, domStem.length).map((w) => w[0]).join('');
    if (initialsAll === domStem || initialsFirst === domStem) {
      return { matches: true, bonus: 34 };
    }
    // Partial acronym prefix + brand suffix (e.g. "abctools" <-> "Alpha Beta Corp Tools")
    if (initialsFirst.length >= 2 && domStem.startsWith(initialsFirst) && sigWords.some((w) => w.length >= 3 && domStem.endsWith(w))) {
      return { matches: true, bonus: 26 };
    }
  }

  // 4. Shared 4-char leading stem between domain and first brand word (e.g. "maritech" <-> "Maritime Technologies")
  if (domStem.length >= 4 && firstBrand.length >= 4 && domStem.slice(0, 4) === firstBrand.slice(0, 4)) {
    return { matches: true, bonus: 22 };
  }

  return { matches: false, bonus: 0 };
}

/**
 * Generates a clean, human-readable company name from an email address or domain.
 * Returns '' for generic free webmail domains (gmail, yahoo, outlook, etc.).
 */
export function generateCompanyFromDomain(emailOrDomain: string): string {
  const primary = extractDomainBrandRoot(emailOrDomain);
  if (!primary) return '';

  const tokens = splitDomainBrandTokens(primary);
  return tokens.map(formatCompanyToken).join(' ');
}

/**
 * Checks if an email address or username belongs to a generic/role-based department.
 */
export function isRoleBasedEmail(emailOrUser: string): boolean {
  if (!emailOrUser) return false;
  let user = emailOrUser.toLowerCase().trim();
  if (user.includes('@')) {
    user = user.split('@')[0].trim();
  }
  user = user.replace(/\d+$/g, '');
  const tokens = user.split(/[._\-+]+/).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.some((t) => GENERIC_ROLE_ACCOUNTS.has(t));
}

/**
 * Capitalizes first letter of string and lowercases the remainder.
 */
export function capitalizeWord(word: string): string {
  if (!word) return '';
  const clean = word.trim().replace(/[^a-zA-Z\u00C0-\u024F]/g, '');
  if (!clean) return '';
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function normalizeAsciiLookup(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '');
}

function isLikelyFirstName(token: string): boolean {
  return COMMON_FIRST_NAMES.has(normalizeAsciiLookup(token));
}

function isLikelySurname(token: string): boolean {
  const norm = normalizeAsciiLookup(token);
  if (COMMON_SURNAMES.has(norm)) return true;
  if (norm.length >= 5 && SURNAME_SUFFIX_RE.test(norm) && !COMMON_FIRST_NAMES.has(norm)) return true;
  return false;
}

/**
 * Parses and cleanly arranges First Name, Last Name, and Full Name from an email address or username.
 * Supports:
 *  - firstname.lastname@ (e.g. john.smith@ -> John Smith)
 *  - lastname.firstname@ (e.g. smith.john@ -> John Smith)
 *  - initial.lastname@   (e.g. j.smith@ -> J. Smith)
 *  - lastname.initial@   (e.g. smith.j@ -> J. Smith; anna.m@ -> Anna M.)
 *  - "Last, First" explicit names (e.g. "Schmidt, Anna" -> Anna Schmidt)
 */
export function parseNameFromEmail(
  emailOrUser: string,
  fallbackName?: string,
  nameOrder: NameOrderMode = 'auto'
): ParsedNameResult {
  const roleBased = isRoleBasedEmail(emailOrUser);

  // 1. Explicit personal name provided (e.g. from CSV column)
  if (fallbackName && fallbackName.trim() && !fallbackName.includes('@')) {
    const cleanFallback = fallbackName.trim().replace(/["']/g, '');
    const isCompanyPlaceholder = /^(company|corporate|lead|unknown|client|customer|vendor|supplier|organization|n\/a|none|-)$/i.test(cleanFallback);

    if (!isCompanyPlaceholder) {
      // Handle "Last, First" format automatically
      if (cleanFallback.includes(',')) {
        const commaParts = cleanFallback.split(',').map((s) => s.trim()).filter(Boolean);
        if (commaParts.length === 2) {
          const ln = capitalizeWord(commaParts[0]);
          const fn = capitalizeWord(commaParts[1].split(/\s+/)[0] || '');
          if (fn && ln) {
            return { firstName: fn, lastName: ln, fullName: `${fn} ${ln}`, isRoleBased: roleBased, detectedPattern: 'explicit' };
          }
        }
      }

      const parts = cleanFallback.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        const p0 = capitalizeWord(parts[0]);
        const p1 = capitalizeWord(parts[parts.length - 1]);
        if (p0 && p1) {
          if (parts[0].replace(/\./g, '').length === 1) {
            const init = `${p0}.`;
            return { firstName: init, lastName: p1, fullName: `${init} ${p1}`, isRoleBased: roleBased, detectedPattern: 'initial_last' };
          }
          if (nameOrder === 'last_first') {
            return { firstName: p1, lastName: p0, fullName: `${p1} ${p0}`, isRoleBased: roleBased, detectedPattern: 'last_first' };
          }
          return { firstName: p0, lastName: p1, fullName: `${p0} ${p1}`, isRoleBased: roleBased, detectedPattern: 'explicit' };
        }
      } else if (parts.length === 1) {
        const fn = capitalizeWord(parts[0]);
        if (fn && !GENERIC_ROLE_ACCOUNTS.has(fn.toLowerCase())) {
          return { firstName: fn, lastName: '', fullName: fn, isRoleBased: roleBased, detectedPattern: 'explicit' };
        }
      }
    }
  }

  // 2. Skip generic role addresses when no explicit personal name is present
  if (roleBased) {
    return { firstName: '', lastName: '', fullName: '', isRoleBased: true, detectedPattern: 'role' };
  }

  if (!emailOrUser) {
    return { firstName: '', lastName: '', fullName: '', isRoleBased: false, detectedPattern: 'none' };
  }

  // 3. Extract local-part before @ and strip trailing digits
  let user = emailOrUser.toLowerCase().trim();
  if (user.includes('@')) {
    user = user.split('@')[0].trim();
  }
  user = user.replace(/\d+$/g, '');

  // Split on dot, underscore, hyphen, or plus
  const rawTokens = user
    .split(/[._\-+]+/)
    .map((t) => t.trim().replace(/[^a-zA-Z\u00C0-\u024F]/g, ''))
    .filter((t) => t.length > 0 && !GENERIC_ROLE_ACCOUNTS.has(t.toLowerCase()));

  if (rawTokens.length === 0) {
    return { firstName: '', lastName: '', fullName: '', isRoleBased: false, detectedPattern: 'none' };
  }

  // Case A: initial.lastname@ (e.g. j.smith@, m_mueller@)
  if (rawTokens.length >= 2 && rawTokens[0].length === 1 && rawTokens[rawTokens.length - 1].length > 1) {
    const initial = `${capitalizeWord(rawTokens[0])}.`;
    const ln = capitalizeWord(rawTokens[rawTokens.length - 1]);
    return {
      firstName: initial,
      lastName: ln,
      fullName: `${initial} ${ln}`,
      isRoleBased: false,
      detectedPattern: 'initial_last',
    };
  }

  // Case B: name.initial@ (e.g. smith.j@ vs anna.m@)
  if (rawTokens.length === 2 && rawTokens[0].length > 1 && rawTokens[1].length === 1) {
    const word = capitalizeWord(rawTokens[0]);
    const initial = `${capitalizeWord(rawTokens[1])}.`;
    const treatAsLastFirst =
      nameOrder === 'last_first' ||
      (nameOrder === 'auto' && isLikelySurname(rawTokens[0]) && !isLikelyFirstName(rawTokens[0]));

    if (treatAsLastFirst) {
      return {
        firstName: initial,
        lastName: word,
        fullName: `${initial} ${word}`,
        isRoleBased: false,
        detectedPattern: 'initial_last',
      };
    }
    return {
      firstName: word,
      lastName: initial,
      fullName: `${word} ${initial}`,
      isRoleBased: false,
      detectedPattern: 'first_initial',
    };
  }

  // Filter out middle single-letter initials when there are 2+ full words (e.g. john.a.smith@ -> John Smith)
  const fullTokens = rawTokens.filter((t) => t.length > 1);

  // Case C: Two or more full words -> firstname.lastname@ OR lastname.firstname@
  if (fullTokens.length >= 2) {
    const t0 = fullTokens[0];
    const t1 = fullTokens[fullTokens.length - 1];
    const c0 = capitalizeWord(t0);
    const c1 = capitalizeWord(t1);

    if (nameOrder === 'last_first') {
      return {
        firstName: c1,
        lastName: c0,
        fullName: `${c1} ${c0}`,
        isRoleBased: false,
        detectedPattern: 'last_first',
      };
    }

    if (nameOrder === 'first_last') {
      return {
        firstName: c0,
        lastName: c1,
        fullName: `${c0} ${c1}`,
        isRoleBased: false,
        detectedPattern: 'first_last',
      };
    }

    // Auto-detect lastname.firstname@ vs firstname.lastname@
    const t0First = isLikelyFirstName(t0);
    const t1First = isLikelyFirstName(t1);
    const t0Sur = isLikelySurname(t0);
    const t1Sur = isLikelySurname(t1);

    const flipToFirstLast =
      (t1First && !t0First) ||
      (t0Sur && !t1Sur && !t0First) ||
      (t0Sur && t1First && !t1Sur);

    if (flipToFirstLast) {
      return {
        firstName: c1,
        lastName: c0,
        fullName: `${c1} ${c0}`,
        isRoleBased: false,
        detectedPattern: 'last_first',
      };
    }

    return {
      firstName: c0,
      lastName: c1,
      fullName: `${c0} ${c1}`,
      isRoleBased: false,
      detectedPattern: 'first_last',
    };
  }

  // Case D: Single token (e.g. anna@ or jsmith@)
  if (fullTokens.length === 1) {
    const single = fullTokens[0];
    // Detect glued initial + known surname (e.g. jsmith@ -> J. Smith, mschmidt@ -> M. Schmidt)
    if (single.length >= 5 && !isLikelyFirstName(single)) {
      const rest = single.slice(1);
      if (COMMON_SURNAMES.has(normalizeAsciiLookup(rest))) {
        const init = `${capitalizeWord(single[0])}.`;
        const ln = capitalizeWord(rest);
        return {
          firstName: init,
          lastName: ln,
          fullName: `${init} ${ln}`,
          isRoleBased: false,
          detectedPattern: 'initial_last',
        };
      }
    }
    const fn = capitalizeWord(single);
    return {
      firstName: fn,
      lastName: '',
      fullName: fn,
      isRoleBased: false,
      detectedPattern: 'single',
    };
  }

  return { firstName: '', lastName: '', fullName: '', isRoleBased: false, detectedPattern: 'none' };
}
