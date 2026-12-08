/**
 * Unified Global MX Mail Provider & Webmail Software Classifier.
 * Shared across server (Node DNS + optional Webmail HTTP probe) and browser UI.
 *
 * Guarantees accurate grouping for:
 *  1. 130+ major, regional (Nordic/EU/US/Asia/LATAM/AU/ZA), hosting, ISP & security gateway MX providers
 *     (including Loopia, One.com, IONOS, Strato, Hetzner, OVHcloud, Aruba, Hostinger, SiteGround, etc.)
 *  2. Webmail / Groupware software platforms (Roundcube, cPanel, Plesk, DirectAdmin, Zimbra, Horde,
 *     SOGo/Mailcow, SmarterMail, IceWarp, Kerio Connect, Open-Xchange, Exchange/OWA, SnappyMail, etc.)
 *  3. Dynamic external MX host grouping: ANY unrecognized third-party MX host is automatically grouped
 *     by its registrable root domain (e.g. "Myhost (myhost.se)") instead of dumped into Private / Custom.
 *  4. Clean separation between Self-Hosted own-domain mailservers vs No MX Record / Inactive domains.
 */

export const MX_PROVIDER_PATTERNS: Array<[string, string[]]> = [
  // --- Major Global Enterprise Suites ---
  ['Google Workspace', ['google.com', 'googlemail.com', 'aspmx.l.google.com', 'l.google.com', 'smtp.google.com', 'gmail-smtp-in.l.google.com', 'googlehosted.com']],
  ['Microsoft 365', ['protection.outlook.com', 'mail.protection.outlook.com', 'outlook.com', 'office365.com', 'microsoft.com', 'hotmail.com', 'live.com', 'olc.protection.outlook.com', 'eo.outlook.com', 'mail.eo.outlook.com', 'mx.microsoft']],
  ['Zoho Mail', ['zoho.com', 'zoho.eu', 'zoho.in', 'zoho.com.au', 'zoho.com.cn', 'zoho.jp', 'zohomail.com', 'zohomail.eu']],
  ['Apple iCloud', ['icloud.com', 'me.com', 'mac.com', 'apple.com']],
  ['Yahoo / AOL Mail', ['yahoodns.net', 'yahoo.com', 'aol.com', 'am0.yahoodns.net']],

  // --- Nordic Hosting & Webmail Providers (Sweden, Norway, Denmark, Finland, Iceland) ---
  ['Loopia', ['loopia.se', 'loopia.no', 'loopia.rs', 'loopiadns.com', 'loopia.com', 'loopia.eu']],
  ['One.com', ['one.com', 'b-one.net']],
  ['Binero', ['binero.se', 'binero.net']],
  ['Oderland', ['oderland.com', 'oderland.se']],
  ['Miss Hosting', ['misshosting.com', 'misshosting.se', 'missgroup.com', 'servage.net']],
  ['Simply.com (UnoEuro)', ['simply.com', 'unoeuro.com']],
  ['Surftown', ['surftown.com', 'surftown.se', 'surftown.dk']],
  ['Domeneshop (Domainnameshop)', ['domeneshop.no', 'domainnameshop.com']],
  ['Webhuset', ['webhuset.no']],
  ['Pro ISP', ['proisp.no', 'proisp.eu']],
  ['Syse', ['syse.no']],
  ['Uniweb', ['uniweb.no']],
  ['Inleed', ['inleed.net', 'inleed.se', 'primeweb.se']],
  ['FS Data', ['fsdata.se']],
  ['City Network', ['citynetwork.se', 'citynetworkhosting.com']],
  ['Bahnhof', ['bahnhof.se', 'bahnhof.net']],
  ['Telia', ['telia.com', 'telia.se', 'telia.fi', 'telia.dk', 'telia.no', 'teliasonera.net']],
  ['Telenor', ['telenor.net', 'telenor.se', 'telenor.no', 'telenor.dk', 'bredband.net']],
  ['Crystone', ['crystone.se', 'crystone.net']],
  ['Ballou', ['ballou.se']],
  ['Glesys', ['glesys.se', 'glesys.net']],
  ['EgenSajt', ['egensajt.se']],
  ['Svenska Domäner', ['svenskadomaner.se']],
  ['Strato / Loopia Group (Curanet)', ['curanet.dk', 'wannafind.dk', 'dandomain.dk', 'scannet.dk', 'zitcom.dk', 'azehosting.net']],
  ['Louhi / Nebula / Zoner FI', ['louhi.net', 'louhi.fi', 'nebula.fi', 'zoner.fi', 'planeetta.net', 'kapsi.fi', 'domainhotelli.fi', 'webhotelli.fi', 'elisa.fi', 'dna.fi']],
  ['1984 / ISNIC', ['1984.is', 'simnet.is']],

  // --- Email Security Gateways & Anti-Spam Relays ---
  ['Mimecast', ['mimecast.com', 'mimecast-offshore.com', 'mimecast.co.za', 'mimecast.co.uk']],
  ['Proofpoint', ['pphosted.com', 'ppe-hosted.com', 'proofpoint.com', 'proofpointessentials.com']],
  ['Barracuda', ['barracudanetworks.com', 'ess.barracuda.com', 'barracuda.com', 'cuda-inc.com']],
  ['Cisco IronPort / Secure Email', ['iphmx.com', 'ironport.com', 'ces.cisco.com', 'cisco.com']],
  ['SpamExperts (N-able)', ['spamexperts.com', 'antispamcloud.com', 'spamexperts.net', 'spamexperts.eu', 'mailspamprotection.com']],
  ['Hornetsecurity', ['hornetsecurity.com', 'antispameurope.com', 'spamina.com']],
  ['Sophos Email', ['sophos.com', 'hydra.sophos.com', 'reflexion.net']],
  ['Trend Micro', ['trendmicro.com', 'trendmicro.eu', 'tmes.trendmicro.com', 'tmes.trendmicro.eu', 'hes.trendmicro.com']],
  ['Symantec / Broadcom Email Security', ['messagelabs.com', 'symantec.com', 'broadcom.com']],
  ['Forcepoint', ['mailcontrol.com', 'forcepoint.com', 'websense.com']],
  ['Check Point / Avanan', ['avanan.net', 'checkpoint.com', 'emailsecurity.checkpoint.com']],
  ['Trellix / FireEye', ['fireeyecloud.com', 'trellix.com']],
  ['Retarus', ['retarus.com', 'retarus.net']],
  ['AppRiver / Zix / OpenText', ['appriver.com', 'arsmtp.com', 'zixmail.net', 'zixcorp.com', 'zixport.com']],
  ['SpamTitan (TitanHQ)', ['spamtitan.com', 'titanhq.com']],
  ['MailRoute', ['mailroute.net']],
  ['MailChannels', ['mailchannels.net']],
  ['FuseMail (VIPRE)', ['fusemail.net', 'vipre.com', 'mxthunder.net', 'mxthunder.com']],
  ['Fortinet FortiMail', ['fortimail.com', 'fortimailcloud.com']],
  ['Eleven / ESET / Cleanmail', ['eleven.de', 'cleanmail.ch', 'seppmail.cloud', 'spamhero.com', 'spamhero.net', 'mailanyone.net', 'mxguarddog.com', 'mxlogic.net', 'everycloudtech.com', 'everycloudtech.us', 'securence.com', 'duocircle.com', 'librasva.com', 'vadesecure.com', 'altospam.com', 'mailinblack.com', 'mailcleaner.net', 'halon.io', 'no-spam.ch']],
  ['Cloudflare Email Routing', ['mx.cloudflare.net', 'cloudflare.net']],

  // --- European Hosting & Mail Providers ---
  ['IONOS (1&1)', ['ionos.com', 'ionos.de', 'ionos.co.uk', 'ionos.fr', 'ionos.es', 'ionos.it', '1and1.com', '1and1.de', '1and1.co.uk', '1and1.fr', 'kundenserver.de', 'perfora.net', 'schlund.de', '1und1.de']],
  ['Strato', ['rzone.de', 'strato.de', 'strato.com', 'strato-hosting.eu']],
  ['Hetzner', ['your-server.de', 'hetzner.de', 'hetzner.com', 'hetzner.hosting']],
  ['ALL-INKL', ['kasserver.com', 'all-inkl.com']],
  ['Host Europe', ['hosteurope.de', 'webpack.hosteurope.de', 'he-hosting.de']],
  ['DomainFactory', ['ispgateway.de', 'df.eu']],
  ['Mittwald', ['mittwald.de', 'mittwaldserver.info']],
  ['Netcup', ['netcup.net', 'netcup.de']],
  ['Dogado / Alfahosting / Checkdomain', ['dogado.net', 'dogado.de', 'alfahosting-server.de', 'checkdomain.de', 'profihost.com', 'udag.de', 'united-domains.de', 'manitu.de', 'goneo.de', 'webgo.de', 'timmehosting.de', 'world4you.com', 'easyname.eu']],
  ['GMX / Web.de / Mail.com', ['gmx.net', 'gmx.de', 'gmx.com', 'web.de', 'mail.com', 'ui-global-dns.de', '1und1.com']],
  ['OVHcloud', ['ovh.net', 'ovh.com', 'ovh.ca', 'ovh.co.uk', 'ovh.ie', 'mail.ovh.net']],
  ['Gandi', ['gandi.net', 'mail.gandi.net']],
  ['Infomaniak', ['infomaniak.ch', 'infomaniak.com', 'mta-gw.infomaniak.ch']],
  ['Hostpoint', ['hostpoint.ch']],
  ['Cyon', ['cyon.ch', 'cyon.net']],
  ['Metanet / Green.ch / Novatrend', ['metanet.ch', 'green.ch', 'novatrend.ch', 'swizzonic.ch', 'switchplus.ch', 'hoststar.ch', 'nine.ch', 'kreativmedia.ch', 'flowfact.ch']],
  ['Scaleway / Online.net / LWS / Amen', ['scaleway.com', 'online.net', 'lwsdns.com', 'lwspanel.com', 'amen.fr', 'o2switch.net', 'planet-work.com', 'planethoster.net', 'ikoula.com', 'nfrance.com', 'alinto.net', 'sfr.fr', 'orange.fr', 'free.fr', 'laposte.net', 'bbox.fr', 'wanadoo.fr']],
  ['Aruba.it', ['aruba.it', 'arubabusiness.it', 'arubapec.it', 'technorail.com']],
  ['Register.it / Dada', ['register.it', 'dada.eu', 'netsons.com', 'netsons.net', 'serverplan.com', 'keliweb.it', 'shellrent.com', 'vhosting-it.com', 'tophost.it', 'ergonet.it', 'seeweb.it', 'libero.it', 'tiscali.it', 'tim.it', 'legalmail.it']],
  ['TransIP', ['transip.email', 'transip.nl', 'transip.eu']],
  ['Combell / Team.blue', ['combell.com', 'combell.net', 'mailprotect.be', 'register.be', 'priorweb.be', 'telenet.be', 'skynet.be', 'proximus.be']],
  ['Vimexx / Antagonist / Hostnet NL', ['vimexx.nl', 'zxcs.nl', 'antagonist.nl', 'hostnet.nl', 'mijndomein.nl', 'versio.nl', 'yourhosting.nl', 'sohosted.com', 'savvii.nl', 'pcextreme.nl', 'kpnmail.nl', 'kpn.net', 'ziggo.nl', 'xs4all.nl', 'strato.nl', 'vevida.com', 'neostrada.nl', 'cloud86.nl']],
  ['Home.pl / Nazwa.pl / CyberFolks (PL)', ['home.pl', 'nazwa.pl', 'cyberfolks.pl', 'hekko.pl', 'linuxpl.com', 'lh.pl', 'kei.pl', 'zenbox.pl', 'atthouse.pl', 'dhosting.pl', 'iq.pl', 'aftermarket.pl', 'az.pl', 'ogicom.pl', 'onet.pl', 'wp.pl', 'interia.pl', 'o2.pl']],
  ['Wedos / Forpsi / Active24 / Seznam (CZ/SK)', ['wedos.net', 'wedos.com', 'forpsi.com', 'active24.com', 'active24.cz', 'active24.sk', 'websupport.sk', 'websupport.cz', 'seznam.cz', 'ignum.cz', 'savana.cz', 'cesky-hosting.cz', 'exohosting.sk', 'station.sk', 'stable.cz']],
  ['Arsys / Dinahosting / Cdmon / DonDominio (ES)', ['arsys.es', 'servidoresdns.net', 'dinahosting.com', 'nominalia.com', 'cdmon.net', 'cdmon.com', 'dondominio.com', 'raiola.net', 'raiolanetworks.es', 'webempresa.eu', 'acens.net', 'acens.com', 'piensasolutions.com', 'profesionalhosting.com', 'lucushost.com', 'loading.es', 'sered.net', 'amen.pt', 'dominios.pt', 'ptisp.pt', 'webhs.pt', 'sapo.pt']],
  ['UK Hosting (Fasthosts / 123-reg / Heart / Krystal / 20i)', ['fasthosts.co.uk', 'livemail.co.uk', '123-reg.co.uk', 'heartinternet.uk', 'heartinternet.co.uk', 'extendcp.co.uk', 'krystal.uk', 'krystal.co.uk', 'stackmail.com', '20i.com', 'names.co.uk', 'mythic-beasts.com', 'ukfast.net', 'easily.co.uk', 'zen.co.uk', 'lcn.com', 'tsohost.co.uk', 'vidahost.com', 'btinternet.com', 'bt.com']],

  // --- Global Hosting, Registrars & Cloud Mail ---
  ['GoDaddy', ['secureserver.net', 'godaddy.com', 'mediatemple.net']],
  ['Namecheap / PrivateEmail', ['registrar-servers.com', 'privateemail.com', 'jellyfish.systems', 'web-hosting.com', 'namecheaphosting.com']],
  ['Open-Xchange (OX App Suite)', ['oxcs.net', 'open-xchange.com', 'appsuite.cloud']],
  ['Titan Email', ['titan.email', 'flockmail.com']],
  ['Hostinger', ['hostinger.com', 'hostinger.in', 'hostinger.co.uk', 'hostinger.de', 'hostinger.fr', 'hstgr.io']],
  ['SiteGround', ['siteground.net', 'siteground.com', 'siteground.eu', 'siteground.biz', 'sgcpanel.com', 'sgvps.net']],
  ['Bluehost / Newfold / EIG', ['bluehost.com', 'hostgator.com', 'hostmonster.com', 'justhost.com', 'websitewelcome.com', 'unifiedlayer.com', 'eigbox.net', 'ipage.com', 'fatcow.com', 'ipower.com', 'domain.com', 'powweb.com', 'startlogic.com', 'networksolutions.com', 'netsolmail.net', 'register.com', 'web.com', 'myregisteredsite.com']],
  ['DreamHost', ['dreamhost.com', 'mail.dreamhost.com']],
  ['A2 Hosting', ['a2hosting.com', 'supercp.com']],
  ['InMotion Hosting', ['inmotionhosting.com', 'servconfig.com']],
  ['HostPapa / GreenGeeks / LiquidWeb', ['hostpapa.com', 'hostpapa.net', 'greengeeks.com', 'greengeeks.net', 'liquidweb.com', 'stormondemand.com', 'nexcess.net', 'pair.com', 'pairserver.com', 'hostwinds.com', 'interserver.net', 'tmdhosting.com', 'fastcomet.com', 'chemi.cloud', 'chemicloud.com', 'scala.hosting', 'scalahosting.com', 'wpengine.com', 'kinsta.com', 'cloudways.com', 'flywheel.com', 'pantheon.io', 'site5.com', 'hostiso.com', 'verpex.com', 'stablehost.com', 'hawkhost.com', 'mddhosting.com', 'hostarmada.net', 'rocket.net']],
  ['Rackspace', ['emailsrvr.com', 'rackspace.com']],
  ['Hover / Tucows / OpenSRS', ['hostedemail.com', 'hover.com', 'tucows.com', 'opensrs.net']],
  ['Porkbun', ['porkbun.com', 'fwd1.porkbun.com', 'fwd2.porkbun.com']],
  ['Name.com / Dynadot / Gname / Enom', ['name.com', 'dynadot.com', 'enom.com', 'registrar.eu', 'openprovider.eu', 'namebrightmail.com', 'namesilo.com', 'epizy.com', 'bodis.com', 'sedoparking.com', 'above.com', 'parkingcrew.net']],
  ['Spacemail (Spaceship)', ['spacemail.com', 'spaceship.com']],
  ['Amazon SES / WorkMail', ['amazonses.com', 'awsapps.com', 'amazonaws.com']],
  ['Intermedia / Sherweb / Apptix', ['intermedia.net', 'serverdata.net', 'sherweb.com', 'sherweb2010.com', 'apptix.net', 'exghost.com', 'myoutlookonline.com', 'msoutlookonline.net']],
  ['Wix / Squarespace / Shopify', ['wix.com', 'wixdns.net', 'squarespace.com', 'shopify.com']],
  ['ImprovMX / ForwardEmail / Mail Forwarding', ['improvmx.com', 'forwardemail.net', 'fwd.host', 'addy.io', 'anonaddy.com', 'simplelogin.co', 'simplelogin.io', 'pobox.com', 'hanami.run', 'mailwip.com']],

  // --- Privacy & Independent Email Providers ---
  ['Fastmail', ['fastmail.com', 'fastmail.fm', 'messagingengine.com']],
  ['ProtonMail', ['protonmail.ch', 'proton.me', 'protonmail.com']],
  ['Tuta (Tutanota)', ['tutanota.de', 'tutanota.com', 'tuta.io', 'tuta.com']],
  ['Migadu', ['migadu.com']],
  ['Mailfence', ['mailfence.com']],
  ['Mailbox.org', ['mailbox.org']],
  ['Posteo', ['posteo.de']],
  ['Runbox', ['runbox.com']],
  ['StartMail', ['startmail.com']],
  ['Hey.com', ['hey.com']],
  ['Soverin', ['soverin.net']],
  ['Purelymail', ['purelymail.com']],
  ['MXroute', ['mxrouting.net', 'mxroute.com']],
  ['PolarisMail', ['polarismail.com', 'emailarray.com']],
  ['Greatmail', ['greatmail.com']],
  ['LuxSci', ['luxsci.com']],
  ['Paubox', ['paubox.com']],
  ['Hushmail', ['hushmail.com']],
  ['Kolab Now', ['kolabnow.com']],
  ['Infobip', ['infobip.com']],

  // --- Dedicated Webmail / Groupware Platforms (DNS Host Indicators) ---
  ['Roundcube Webmail', ['roundcube.net', 'roundcube.org']],
  ['Zimbra', ['zimbra.com', 'zimbracloud.com', 'synacor.com']],
  ['IceWarp', ['icewarp.com', 'icewarpcloud.com', 'icewarpcloud.in', 'icewarpcloud.eu', 'icewarpcloud.us']],
  ['SmarterMail', ['smartermail.com', 'smartertools.com']],
  ['Kerio Connect', ['kerio.com', 'keriocloud.com']],
  ['cPanel / WHM', ['cpanel.net', 'cprapid.com']],
  ['Plesk', ['plesk.com', 'plesk.page']],
  ['DirectAdmin', ['directadmin.com']],
  ['Atmail', ['atmail.com', 'atmailcloud.com']],
  ['Mailcow / SOGo', ['mailcow.email', 'sogo.nu']],
  ['CrossBox', ['crossbox.io']],
  ['Carbonio / Zextras', ['zextras.com']],

  // --- Transactional / ESP / Helpdesk Inbound MX ---
  ['Mailgun', ['mailgun.org', 'mailgun.com']],
  ['SendGrid', ['sendgrid.net', 'sendgrid.com']],
  ['Brevo / Sendinblue', ['sendinblue.com', 'brevo.com']],
  ['Postmark', ['postmarkapp.com', 'inbound.postmarkapp.com']],
  ['SparkPost', ['sparkpostmail.com', 'sparkpost.com']],
  ['Mandrill / Mailchimp', ['mandrillapp.com', 'mailchimp.com']],
  ['Mailjet', ['mailjet.com']],
  ['Resend', ['resend.com', 'resend.dev']],
  ['Elastic Email', ['elasticemail.com']],
  ['SocketLabs', ['socketlabs.com']],
  ['MailerSend', ['mailersend.net', 'mailersend.com']],
  ['SMTP2GO', ['smtp2go.com']],
  ['SendPulse', ['sendpulse.com']],
  ['Zendesk', ['zendesk.com']],
  ['Freshdesk', ['freshdesk.com']],
  ['Intercom', ['intercom.io', 'intercom-mail.com']],
  ['Help Scout', ['helpscout.net']],
  ['Front', ['frontapp.com']],
  ['HubSpot', ['hubspotemail.net', 'hubspot.com']],
  ['Salesforce', ['salesforce.com', 'exacttarget.com']],

  // --- Eastern Europe / Russia / CIS ---
  ['Yandex', ['yandex.net', 'yandex.com', 'yandex.ru', 'ya.ru']],
  ['Mail.ru / VK Workspace', ['mail.ru', 'biz.mail.ru', 'vk.com']],
  ['Reg.ru / Beget / Timeweb', ['reg.ru', 'hosting.reg.ru', 'beget.com', 'beget.ru', 'timeweb.ru', 'nic.ru', 'masterhost.ru', 'sweb.ru', 'selectel.ru', 'rambler.ru']],
  ['Ukr.net / Ukraine Hosting', ['ukr.net', 'ukraine.com.ua', 'mirohost.net', 'nic.ua', 'imena.ua', 'hvosting.ua']],

  // --- Asia-Pacific, Middle East, Africa & Latin America ---
  ['Alibaba Mail (Aliyun)', ['mxhichina.com', 'aliyun.com', 'alibaba.com', 'hichina.com', 'qiye.aliyun.com', 'alibaba-inc.com', 'dingtalk.com']],
  ['Tencent Exmail (QQ Enterprise)', ['qq.com', 'exmail.qq.com', 'mxbiz1.qq.com', 'mxbiz2.qq.com', 'foxmail.com']],
  ['NetEase Enterprise Mail (163/126)', ['163.com', '126.com', 'qiye.163.com', 'netease.com', 'yeah.net', 'ym.163.com']],
  ['Feishu / Lark Mail', ['larksuite.com', 'feishu.cn']],
  ['Sina / Sohu / 263 / Coremail', ['sina.com', 'sina.net', 'sohu.com', '263xmail.com', '263.net', 'corpease.net', 'coremail.cn', 'icoremail.net', '35.com', 'china-channel.com', 'xinnet.com', 'global-mail.cn']],
  ['Huawei Cloud Mail', ['huaweicloud.com']],
  ['Japan Hosting (Sakura / Xserver / Onamae)', ['sakura.ne.jp', 'xserver.jp', 'lolipop.jp', 'onamae.com', 'onamae.ne.jp', 'gmoserver.jp', 'conoha.ne.jp', 'heteml.jp', 'coreserver.jp', 'value-domain.com', 'ocn.ne.jp', 'nifty.com', 'kagoya.net', 'cpi.ad.jp', 'alpha-mail.jp', 'sixcore.ne.jp']],
  ['Korea (Naver Works / Daum / Cafe24 / Gabia)', ['worksmobile.com', 'naver.com', 'daum.net', 'kakao.com', 'cafe24.com', 'gabia.com', 'hiworks.co.kr', 'whois.co.kr', 'whoisworks.com', 'dooray.com', 'hanmail.net']],
  ['India (Rediffmail / BigRock / Netcore)', ['rediffmailpro.com', 'rediffmail.com', 'rediff.com', 'bigrock.in', 'orderbox-dns.com', 'net4india.com', 'netcore.co.in', 'logix.in', 'mithi.com', 'webmail.co.in']],
  ['Australia / NZ (VentraIP / Crazy Domains / Telstra)', ['ventraip.com.au', 'synergywholesale.com', 'crazydomains.com', 'crazydomains.com.au', 'netregistry.net', 'melbourneit.com.au', 'tppwholesale.com.au', 'digitalpacific.com.au', 'crucial.com.au', 'telstra.com', 'bigpond.com', 'optus.com.au', 'freeparking.co.nz', '1stdomains.co.nz', 'metaname.net', 'xtra.co.nz']],
  ['South Africa (Xneelo / Afrihost / Domains.co.za)', ['xneelo.co.za', 'hetzner.co.za', 'serv.co.za', 'dns-h.com', 'afrihost.com', 'afrihost.co.za', 'domains.co.za', 'mweb.co.za', 'vox.co.za', 'internet.org.za', '1-grid.com', 'hostafrica.co.za', 'elitehost.co.za', 'truehost.co.ke', 'whogohost.com', 'qservers.net']],
  ['Turkey (Natro / Turhost / Guzel / Yandex TR)', ['natrohost.com', 'turhost.com', 'guzel.net.tr', 'guzelhosting.com', 'isimtescil.net', 'ihs.com.tr', 'ni.net.tr', 'alastyr.com', 'turkticaret.net', 'doruk.net.tr', 'veridyen.com', 'radore.com', 'uzmanposta.com']],
  ['Latin America (Locaweb / UOL / KingHost / Umbler)', ['locaweb.com.br', 'uol.com.br', 'uolhost.com.br', 'kinghost.net', 'umbler.com', 'uni5.net', 'hostgator.com.br', 'terra.com.br', 'registro.br', 'skymail.net.br', 'mandic.com.br', 'redehost.com.br', 'dialhost.com.br', 'integrator.com.br', 'weblink.com.br', 'donweb.com', 'ferozo.com', 'neubox.net', 'hospedando.com.mx']],

  // --- Major Telecom / Consumer ISPs ---
  ['Deutsche Telekom / T-Online', ['t-online.de', 'telekom.de', 't-ipnet.de', 'dtag.de']],
  ['Swisscom / Bluewin', ['bluewin.ch', 'swisscom.ch', 'hispeed.ch', 'sunrise.ch']],
  ['Vodafone', ['vodafone.de', 'vodafone.it', 'vodafone.co.uk', 'vodafone.es', 'arcor.de', 'kabelmail.de']],
  ['Comcast / AT&T / Verizon / Cox', ['comcast.net', 'att.net', 'sbcglobal.net', 'verizon.net', 'cox.net', 'charter.net', 'spectrum.net', 'bell.net', 'rogers.com', 'shaw.ca', 'telus.net']],
];

/**
 * Software/brand token hints checked against MX hostnames and direct webmail target URLs
 * when no exact provider domain suffix matched.
 */
const MX_KEYWORD_PROVIDERS: Array<[string, RegExp]> = [
  ['Loopia', /(^|[.-])loopia([.-]|$)/i],
  ['Roundcube Webmail', /(^|[.-])roundcube(mail)?([.-]|$)/i],
  ['cPanel Webmail', /(^|[.-])(cpanel|whm|cprapid)([.-]|$)/i],
  ['Plesk Webmail', /(^|[.-])plesk([.-]|$)/i],
  ['DirectAdmin', /(^|[.-])directadmin([.-]|$)/i],
  ['Zimbra', /(^|[.-])zimbra([.-]|$)/i],
  ['Horde Webmail', /(^|[.-])horde([.-]|$)/i],
  ['SOGo / Mailcow', /(^|[.-])(sogo|mailcow)([.-]|$)/i],
  ['SnappyMail / RainLoop', /(^|[.-])(snappymail|rainloop)([.-]|$)/i],
  ['SquirrelMail', /(^|[.-])squirrelmail([.-]|$)/i],
  ['IceWarp', /(^|[.-])icewarp([.-]|$)/i],
  ['SmarterMail', /(^|[.-])smartermail([.-]|$)/i],
  ['Kerio Connect', /(^|[.-])kerio([.-]|$)/i],
  ['MDaemon', /(^|[.-])mdaemon([.-]|$)/i],
  ['Axigen', /(^|[.-])axigen([.-]|$)/i],
  ['MailEnable', /(^|[.-])mailenable([.-]|$)/i],
  ['AfterLogic WebMail', /(^|[.-])afterlogic([.-]|$)/i],
  ['Atmail', /(^|[.-])atmail([.-]|$)/i],
  ['CrossBox', /(^|[.-])crossbox([.-]|$)/i],
  ['Open-Xchange (OX App Suite)', /(^|[.-])(open-?xchange|oxappsuite)([.-]|$)/i],
  ['iRedMail', /(^|[.-])iredmail([.-]|$)/i],
  ['Carbonio / Zextras', /(^|[.-])(carbonio|zextras)([.-]|$)/i],
  ['Proxmox Mail Gateway', /(^|[.-])(proxmox|pmg\d*)([.-]|$)/i],
  ['SpamExperts (N-able)', /spamexperts|spamfilter/i],
  ['MailCleaner', /mailcleaner/i],
  ['Barracuda', /barracuda/i],
  ['Microsoft Exchange / OWA', /(^|[.-])(owa|exchange|exch\d*)([.-]|$)/i],
];

const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'asn.au',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz', 'ac.nz',
  'co.za', 'org.za', 'net.za', 'gov.za', 'ac.za', 'web.za',
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br', 'ind.br', 'adv.br',
  'co.jp', 'ne.jp', 'or.jp', 'go.jp', 'ac.jp', 'ed.jp', 'gr.jp',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr', 're.kr', 'pe.kr',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.tw', 'org.tw', 'net.tw', 'edu.tw', 'gov.tw',
  'com.hk', 'org.hk', 'net.hk', 'edu.hk', 'gov.hk',
  'com.sg', 'org.sg', 'net.sg', 'edu.sg', 'gov.sg',
  'com.my', 'net.my', 'org.my', 'edu.my', 'gov.my',
  'co.id', 'or.id', 'ac.id', 'go.id', 'web.id',
  'co.th', 'or.th', 'ac.th', 'go.th', 'in.th',
  'com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn',
  'com.ph', 'net.ph', 'org.ph', 'edu.ph', 'gov.ph',
  'co.in', 'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'gov.in',
  'co.il', 'org.il', 'net.il', 'ac.il', 'gov.il',
  'com.tr', 'net.tr', 'org.tr', 'gov.tr', 'edu.tr', 'gen.tr', 'biz.tr', 'info.tr',
  'com.mx', 'org.mx', 'net.mx', 'gob.mx', 'edu.mx',
  'com.ar', 'net.ar', 'org.ar', 'gob.ar', 'edu.ar',
  'com.co', 'net.co', 'org.co', 'gov.co', 'edu.co',
  'com.pe', 'com.cl', 'com.ve', 'com.ec', 'com.uy', 'com.py', 'com.bo',
  'com.pl', 'net.pl', 'org.pl', 'info.pl', 'biz.pl', 'edu.pl', 'gov.pl', 'waw.pl',
  'com.ua', 'net.ua', 'org.ua', 'in.ua', 'kiev.ua', 'kyiv.ua',
  'com.es', 'nom.es', 'org.es', 'gob.es', 'edu.es',
  'com.pt', 'org.pt', 'edu.pt', 'gov.pt',
  'co.ke', 'or.ke', 'ac.ke', 'go.ke',
  'com.ng', 'org.ng', 'net.ng', 'edu.ng', 'gov.ng',
  'com.eg', 'org.eg', 'net.eg', 'edu.eg', 'gov.eg',
  'com.sa', 'net.sa', 'org.sa', 'edu.sa', 'gov.sa',
  'co.ae', 'com.ae', 'net.ae', 'org.ae', 'gov.ae',
  'co.at', 'or.at', 'gv.at', 'ac.at',
  'com.cy', 'com.gr', 'com.hr', 'com.ro', 'com.mt', 'com.pk', 'com.bd', 'com.lk',
  'pp.se', 'tm.se', 'org.se', 'fh.se', 'co.no', 'priv.no',
]);

/** Clean a raw MX record string (e.g. "10 mailcluster.loopia.se." -> "mailcluster.loopia.se") */
export function normalizeMxHostname(raw: string): string {
  if (!raw) return '';
  let s = raw.trim().toLowerCase();
  // Strip priority prefix from DoH answers like "10 mx1.host.com."
  const parts = s.split(/\s+/);
  if (parts.length >= 2 && /^\d+$/.test(parts[0])) {
    s = parts[parts.length - 1];
  }
  s = s.replace(/^(?:https?:\/\/)/, '').split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  s = s.replace(/\.+$/, '').trim();
  return s;
}

/** Extract registrable root domain (e.g. "mailcluster.loopia.se" -> "loopia.se", "mx.foo.co.uk" -> "foo.co.uk") */
export function extractRegistrableDomain(hostname: string): string {
  const clean = normalizeMxHostname(hostname).replace(/^www\./, '');
  if (!clean || !clean.includes('.')) return clean;
  // IP literal check
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean)) return clean;
  const labels = clean.split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
  if (MULTI_PART_TLDS.has(lastTwo) && labels.length >= 3) {
    return `${labels[labels.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

/** Exact host or subdomain boundary match (prevents "one.com" matching "someone.com") */
function hostMatchesDomain(host: string, pattern: string): boolean {
  if (!host || !pattern) return false;
  return host === pattern || host.endsWith(`.${pattern}`);
}

/** Match a single hostname against known MX provider patterns */
export function matchKnownProviderByHost(host: string): string | null {
  const clean = normalizeMxHostname(host);
  if (!clean) return null;

  for (const [provider, patterns] of MX_PROVIDER_PATTERNS) {
    for (const p of patterns) {
      if (hostMatchesDomain(clean, p)) {
        return provider;
      }
    }
  }

  for (const [provider, regex] of MX_KEYWORD_PROVIDERS) {
    if (regex.test(clean)) {
      return provider;
    }
  }

  return null;
}

/** Format an unknown third-party MX root domain cleanly (e.g. "serverhost.se" -> "Serverhost (serverhost.se)") */
function formatDynamicProviderLabel(mxRoot: string): string {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(mxRoot)) {
    return `IP Mailhost (${mxRoot})`;
  }
  const firstLabel = mxRoot.split('.')[0] || mxRoot;
  const brand = firstLabel
    .split(/[-_]+/)
    .filter(Boolean)
    .map(part => (part.length <= 3 && !/^(web|net|box|one|pro|top|red|sky|fox|bit|hub|max)$/i.test(part)
      ? part.toUpperCase()
      : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
  return brand ? `${brand} (${mxRoot})` : mxRoot;
}

export interface DetectMxProviderOptions {
  hasMx?: boolean;
  /** Optional webmail software label discovered via HTTP probe (e.g. "Roundcube Webmail") */
  webmailHint?: string | null;
  /** Optional raw input string (e.g. "https://webmail.loopia.se/roundcube") */
  rawInput?: string;
}

/**
 * Classifies a domain's MX records (+ optional target domain & webmail probe hint)
 * into a specific, clean provider bucket.
 */
export function detectMxProvider(
  exchanges?: string[] | null,
  targetDomain?: string,
  options?: DetectMxProviderOptions
): string {
  const cleanedExchanges = (exchanges || [])
    .map(normalizeMxHostname)
    .filter(h => Boolean(h) && h !== '.' && h !== 'localhost');

  const cleanTarget = targetDomain ? normalizeMxHostname(targetDomain) : '';

  // 1. Check raw URL/input path hints first if user explicitly passed a webmail URL like ".../roundcube"
  if (options?.rawInput) {
    const rawLower = options.rawInput.toLowerCase();
    if (rawLower.includes('loopia')) return 'Loopia';
    if (rawLower.includes('roundcube')) return 'Roundcube Webmail';
    if (rawLower.includes(':2096') || rawLower.includes('/cpanel') || rawLower.includes('cpanel.')) return 'cPanel Webmail';
    if (rawLower.includes('/zimbra')) return 'Zimbra';
    if (rawLower.includes('/horde')) return 'Horde Webmail';
    if (rawLower.includes('/sogo')) return 'SOGo / Mailcow';
    if (rawLower.includes('/snappymail') || rawLower.includes('/rainloop')) return 'SnappyMail / RainLoop';
    if (rawLower.includes('/squirrelmail')) return 'SquirrelMail';
    if (rawLower.includes('/owa')) return 'Microsoft Exchange / OWA';
  }

  // 2. Check MX records against the 130+ known providers (ordered by MX priority)
  for (const ex of cleanedExchanges) {
    const match = matchKnownProviderByHost(ex);
    if (match) return match;
  }

  // 3. Check if the target domain itself is a known provider/webmail host (e.g. webmail.loopia.se, roundcube.foo.com)
  if (cleanTarget) {
    const directMatch = matchKnownProviderByHost(cleanTarget);
    if (directMatch) return directMatch;
  }

  // 4. If no MX records exist and we explicitly know hasMx === false
  if (cleanedExchanges.length === 0) {
    if (options?.webmailHint) return options.webmailHint;
    if (options?.hasMx === false) return 'No MX Record / Inactive';
    return 'Private / Self-Hosted Server';
  }

  // 5. If HTTP Webmail fingerprinting identified Roundcube / cPanel / Plesk / Zimbra / OWA / etc.
  if (options?.webmailHint) {
    return options.webmailHint;
  }

  // 6. Smart Dynamic Third-Party MX Host Grouping:
  // If primary MX belongs to a DIFFERENT registrable domain than the email domain,
  // group automatically by that hosting provider's root domain instead of dumping into Private / Custom!
  const primaryMx = cleanedExchanges[0];
  const mxRoot = extractRegistrableDomain(primaryMx);
  const targetRoot = cleanTarget ? extractRegistrableDomain(cleanTarget) : '';

  if (mxRoot && mxRoot.includes('.') && targetRoot && mxRoot !== targetRoot) {
    return formatDynamicProviderLabel(mxRoot);
  }

  // Even when targetDomain isn't passed, if primaryMx looks like a hosted cluster domain, keep Private unless target differs
  if (mxRoot && mxRoot.includes('.') && !targetRoot) {
    if (/^(mx|mailcluster|mailgw|smtp|relay|antispam|filter|inbound|aspmx)/i.test(primaryMx)) {
      return formatDynamicProviderLabel(mxRoot);
    }
  }

  // 7. Own-domain mailserver with explicit webmail.* hostname
  if (primaryMx.startsWith('webmail.') || cleanTarget.startsWith('webmail.')) {
    return 'Self-Hosted Webmail';
  }

  return 'Private / Self-Hosted Server';
}

/**
 * Checks whether a provider label represents a generic/unresolved self-hosted bucket
 * eligible for optional HTTP webmail software fingerprinting (Roundcube, cPanel, Zimbra, etc.).
 */
export function isGenericSelfHostedProvider(provider: string): boolean {
  return (
    provider === 'Private / Self-Hosted Server' ||
    provider === 'Private / Custom Server' ||
    provider === 'Self-Hosted Webmail' ||
    provider === 'Custom / Private MX' ||
    provider === 'Custom/Private MX'
  );
}

/**
 * Fingerprints webmail software from HTTP response HTML snippet, headers, and final redirect URL.
 */
export function detectWebmailFromHttp(
  htmlSnippet: string,
  headers: Record<string, string | undefined>,
  finalUrl = ''
): string | null {
  const html = (htmlSnippet || '').toLowerCase();
  const url = (finalUrl || '').toLowerCase();
  const server = (headers['server'] || '').toLowerCase();
  const setCookie = (headers['set-cookie'] || '').toLowerCase();
  const poweredBy = (headers['x-powered-by'] || '').toLowerCase();
  const owaVer = (headers['x-owa-version'] || headers['x-feserver'] || '').toLowerCase();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].trim() : '';

  // Specific hosted webmail portals first
  if (url.includes('loopia.se') || url.includes('loopia.no') || url.includes('loopia.rs') || title.includes('loopia')) {
    if (html.includes('roundcube') || html.includes('rcmail') || setCookie.includes('roundcube')) {
      return 'Loopia (Roundcube Webmail)';
    }
    return 'Loopia';
  }
  if (url.includes('one.com/webmail') || url.includes('mail.one.com') || title.includes('one.com webmail')) {
    return 'One.com';
  }
  if (url.includes('webmail.aruba.it') || title.includes('aruba webmail')) return 'Aruba.it';
  if (url.includes('webmail.strato') || title.includes('strato webmail')) return 'Strato';
  if (url.includes('webmail.ionos') || url.includes('mail.ionos') || title.includes('ionos webmail')) return 'IONOS (1&1)';
  if (url.includes('mail.ovh.net') || url.includes('ovh.net/roundcube')) return 'OVHcloud';
  if (url.includes('mail.infomaniak.com')) return 'Infomaniak';
  if (url.includes('hostinger') || html.includes('hpanel.hostinger')) return 'Hostinger';
  if (url.includes('titan.email') || html.includes('titan.email') || html.includes('flockmail')) return 'Titan Email';
  if (url.includes('privateemail.com')) return 'Namecheap / PrivateEmail';
  if (url.includes('secureserver.net') || url.includes('godaddy.com')) return 'GoDaddy';
  if (url.includes('login.microsoftonline.com') || url.includes('outlook.office365.com') || url.includes('outlook.office.com')) {
    return 'Microsoft 365';
  }
  if (url.includes('accounts.google.com') || url.includes('mail.google.com')) {
    return 'Google Workspace';
  }

  // Webmail software signatures (Roundcube, cPanel, Plesk, Zimbra, SOGo, Horde, OWA, etc.)
  if (
    setCookie.includes('roundcube_sess') ||
    html.includes('rcube_webmail') ||
    html.includes('rcmail.') ||
    html.includes('roundcube webmail') ||
    html.includes('roundcubemail') ||
    title.includes('roundcube') ||
    (html.includes('skins/elastic/') && html.includes('program/js/')) ||
    (html.includes('skins/larry/') && html.includes('program/js/')) ||
    url.includes('/roundcube')
  ) {
    return 'Roundcube Webmail';
  }

  if (
    setCookie.includes('webmailrelogin') ||
    setCookie.includes('cprelogin') ||
    server.includes('cpsrvd') ||
    html.includes('cpanel, l.l.c') ||
    html.includes('cpanel, inc') ||
    html.includes('cpanel_magic_revision') ||
    url.includes(':2096') ||
    url.includes(':2095') ||
    title.includes('webmail login') && html.includes('cpanel')
  ) {
    return 'cPanel Webmail';
  }

  if (
    setCookie.includes('zm_auth_token') ||
    setCookie.includes('zm_test') ||
    html.includes('zimbra web client') ||
    html.includes('zimbra collaboration') ||
    html.includes('zclient/') ||
    title.includes('zimbra')
  ) {
    return 'Zimbra';
  }

  if (
    owaVer.length > 0 ||
    url.includes('/owa/auth') ||
    html.includes('outlook web app') ||
    html.includes('owa/auth/logon') ||
    title === 'outlook' && html.includes('owa')
  ) {
    return 'Microsoft Exchange / OWA';
  }

  if (html.includes('mailcow') || title.includes('mailcow')) {
    return 'Mailcow / SOGo';
  }

  if (
    url.includes('/sogo') ||
    setCookie.includes('0xsogo') ||
    html.includes('sogo-root') ||
    title.includes('sogo')
  ) {
    return 'SOGo / Mailcow';
  }

  if (
    setCookie.includes('horde_secret') ||
    url.includes('/horde') ||
    html.includes('horde groupware') ||
    html.includes('imp/login.php') ||
    title.includes('horde')
  ) {
    return 'Horde Webmail';
  }

  if (html.includes('snappymail') || title.includes('snappymail') || html.includes('rainloop') || title.includes('rainloop')) {
    return 'SnappyMail / RainLoop';
  }

  if (html.includes('squirrelmail') || title.includes('squirrelmail')) {
    return 'SquirrelMail';
  }

  if (html.includes('icewarp') || title.includes('icewarp') || server.includes('icewarp')) {
    return 'IceWarp';
  }

  if (html.includes('smartermail') || title.includes('smartermail') || html.includes('smartertools')) {
    return 'SmarterMail';
  }

  if (html.includes('kerio connect') || title.includes('kerio connect') || server.includes('kerio')) {
    return 'Kerio Connect';
  }

  if (html.includes('open-xchange') || html.includes('ox app suite') || url.includes('/appsuite/')) {
    return 'Open-Xchange (OX App Suite)';
  }

  if (server.includes('sw-cp-server') || html.includes('plesk') || poweredBy.includes('plesk')) {
    return 'Plesk Webmail';
  }

  if (server.includes('directadmin') || html.includes('directadmin') || url.includes(':2222')) {
    return 'DirectAdmin';
  }

  if (html.includes('afterlogic') || title.includes('afterlogic')) {
    return 'AfterLogic WebMail';
  }

  if (html.includes('atmail') || title.includes('atmail')) {
    return 'Atmail';
  }

  if (html.includes('crossbox') || title.includes('crossbox')) {
    return 'CrossBox';
  }

  if (html.includes('mailenable') || title.includes('mailenable') || url.includes('/mewebmail')) {
    return 'MailEnable';
  }

  if (html.includes('mdaemon') || html.includes('worldclient')) {
    return 'MDaemon';
  }

  if (html.includes('axigen') || title.includes('axigen')) {
    return 'Axigen';
  }

  if (html.includes('carbonio') || html.includes('zextras')) {
    return 'Carbonio / Zextras';
  }

  if (html.includes('nextcloud') && html.includes('mail')) {
    return 'Nextcloud Mail';
  }

  return null;
}

export function getParentDomainIfSubdomain(domain: string): string | null {
  const clean = normalizeMxHostname(domain);
  const root = extractRegistrableDomain(clean);
  if (root && root !== clean && root.includes('.')) {
    return root;
  }
  return null;
}
