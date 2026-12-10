'use strict';
// Address formats per country, after the postal conventions (Universal Postal Union, Google's address metadata):
// which fields a customer fills in, in which order, what they are called there, which are required, the pattern of
// the postal code and how it is written, and the lists of states/provinces where an address needs one. The checkout
// draws its address form from this (sent to the browser as cfg.address.formats) and the server checks and composes the
// address with the same data, so an order always holds:
//   street (the first address line: "Kerkstraat 1-A", "350 Fifth Avenue"), address2 (apartment, building …),
//   district (neighbourhood: colonia, bairro, suburb …), city, region (state, province, county, prefecture),
//   postal_code (written the local way: "2611 AB", "SW1A 1AA", "K1A 0B1", "01310-100"), country.
// Fields: street_name + house_number (+ house_addition) where the number is written after the street and checked
// apart (NL, BE, DE …), otherwise line1; line2; district; city; region; postal_code.
// Since 10 Dec 2026 every country and territory of ./countries.js has a format: the written-out ones in FORMATS, the
// others from the table P (postal code pattern and place) and NO_POSTAL (countries without postal codes).

const R = (list) => list.split('|').map((x) => { const [code, name] = x.split(':'); return [code, name || code]; });
const REGIONS = {
  US: R('AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|PR:Puerto Rico|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming|AA:Armed Forces Americas|AE:Armed Forces Europe|AP:Armed Forces Pacific'),
  CA: R('AB:Alberta|BC:British Columbia|MB:Manitoba|NB:New Brunswick|NL:Newfoundland and Labrador|NT:Northwest Territories|NS:Nova Scotia|NU:Nunavut|ON:Ontario|PE:Prince Edward Island|QC:Quebec|SK:Saskatchewan|YT:Yukon'),
  AU: R('ACT:Australian Capital Territory|NSW:New South Wales|NT:Northern Territory|QLD:Queensland|SA:South Australia|TAS:Tasmania|VIC:Victoria|WA:Western Australia'),
  BR: R('AC:Acre|AL:Alagoas|AP:Amapá|AM:Amazonas|BA:Bahia|CE:Ceará|DF:Distrito Federal|ES:Espírito Santo|GO:Goiás|MA:Maranhão|MT:Mato Grosso|MS:Mato Grosso do Sul|MG:Minas Gerais|PA:Pará|PB:Paraíba|PR:Paraná|PE:Pernambuco|PI:Piauí|RJ:Rio de Janeiro|RN:Rio Grande do Norte|RS:Rio Grande do Sul|RO:Rondônia|RR:Roraima|SC:Santa Catarina|SP:São Paulo|SE:Sergipe|TO:Tocantins'),
  MX: R('AGS:Aguascalientes|BC:Baja California|BCS:Baja California Sur|CAMP:Campeche|CHIS:Chiapas|CHIH:Chihuahua|CDMX:Ciudad de México|COAH:Coahuila|COL:Colima|DGO:Durango|MEX:Estado de México|GTO:Guanajuato|GRO:Guerrero|HGO:Hidalgo|JAL:Jalisco|MICH:Michoacán|MOR:Morelos|NAY:Nayarit|NL:Nuevo León|OAX:Oaxaca|PUE:Puebla|QRO:Querétaro|Q ROO:Quintana Roo|SLP:San Luis Potosí|SIN:Sinaloa|SON:Sonora|TAB:Tabasco|TAMPS:Tamaulipas|TLAX:Tlaxcala|VER:Veracruz|YUC:Yucatán|ZAC:Zacatecas'),
  IN: R('AN:Andaman and Nicobar Islands|AP:Andhra Pradesh|AR:Arunachal Pradesh|AS:Assam|BR:Bihar|CH:Chandigarh|CT:Chhattisgarh|DN:Dadra and Nagar Haveli and Daman and Diu|DL:Delhi|GA:Goa|GJ:Gujarat|HR:Haryana|HP:Himachal Pradesh|JK:Jammu and Kashmir|JH:Jharkhand|KA:Karnataka|KL:Kerala|LA:Ladakh|LD:Lakshadweep|MP:Madhya Pradesh|MH:Maharashtra|MN:Manipur|ML:Meghalaya|MZ:Mizoram|NL:Nagaland|OR:Odisha|PY:Puducherry|PB:Punjab|RJ:Rajasthan|SK:Sikkim|TN:Tamil Nadu|TG:Telangana|TR:Tripura|UP:Uttar Pradesh|UT:Uttarakhand|WB:West Bengal'),
  JP: R('01:Hokkaido|02:Aomori|03:Iwate|04:Miyagi|05:Akita|06:Yamagata|07:Fukushima|08:Ibaraki|09:Tochigi|10:Gunma|11:Saitama|12:Chiba|13:Tokyo|14:Kanagawa|15:Niigata|16:Toyama|17:Ishikawa|18:Fukui|19:Yamanashi|20:Nagano|21:Gifu|22:Shizuoka|23:Aichi|24:Mie|25:Shiga|26:Kyoto|27:Osaka|28:Hyogo|29:Nara|30:Wakayama|31:Tottori|32:Shimane|33:Okayama|34:Hiroshima|35:Yamaguchi|36:Tokushima|37:Kagawa|38:Ehime|39:Kochi|40:Fukuoka|41:Saga|42:Nagasaki|43:Kumamoto|44:Oita|45:Miyazaki|46:Kagoshima|47:Okinawa'),
  AE: R('AZ:Abu Dhabi|AJ:Ajman|DU:Dubai|FU:Fujairah|RK:Ras al-Khaimah|SH:Sharjah|UQ:Umm al-Quwain'),
  IE: R('Carlow|Cavan|Clare|Cork|Donegal|Dublin|Galway|Kerry|Kildare|Kilkenny|Laois|Leitrim|Limerick|Longford|Louth|Mayo|Meath|Monaghan|Offaly|Roscommon|Sligo|Tipperary|Waterford|Westmeath|Wexford|Wicklow'),
};

// layouts: rows of fields. S = street_name + number (+ addition), A = line1 + line2, P/C = postal code and city …
const L = {
  numbered: [['street_name', 'house_number'], ['line2'], ['postal_code', 'city']],            // street, number; postcode before the city
  numberedNL: [['postal_code', 'house_number', 'house_addition'], ['street_name', 'city']],     // the Dutch way: postcode + number find the street
  postFirst: [['line1'], ['line2'], ['postal_code', 'city']],                                   // most of Europe
  cityFirst: [['line1'], ['line2'], ['city', 'region', 'postal_code']],                         // the Americas, Australia, India
  uk: [['line1'], ['line2'], ['city', 'region'], ['postal_code']],
};

// country → format. label keys: postal (Postal code | ZIP code | Postcode | Eircode | PIN code | CEP | CAP …),
// region (State | Province | County | Prefecture | Emirate …), city (City | Town/City | Suburb …), district
const F = (o) => ({ rows: L.postFirst, require: ['line1', 'city', 'postal_code'], labels: {}, ...o });
const FORMATS = {
  NL: F({ rows: L.numberedNL, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^[1-9]\\d{3}\\s?[A-Z]{2}$', zipFmt: 'nl', example: '2611 AB' }),
  BE: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{4}$', example: '1000' }),
  LU: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^(L-?)?\\d{4}$', zipFmt: 'lu', example: 'L-1234' }),
  DE: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{5}$', example: '10115' }),
  AT: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{4}$', example: '1010' }),
  CH: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{4}$', example: '8001' }),
  LI: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^94[89]\\d$', example: '9490' }),
  DK: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{4}$', example: '1050' }),
  SE: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{3}\\s?\\d{2}$', zipFmt: 'se', example: '114 55' }),
  NO: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{4}$', example: '0150' }),
  FI: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{5}$', example: '00100' }),
  IS: F({ zip: '^\\d{3}$', example: '101' }),
  PL: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{2}-?\\d{3}$', zipFmt: 'pl', example: '00-950' }),
  CZ: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{3}\\s?\\d{2}$', zipFmt: 'se', example: '110 00' }),
  SK: F({ rows: L.numbered, require: ['street_name', 'house_number', 'postal_code', 'city'], zip: '^\\d{3}\\s?\\d{2}$', zipFmt: 'se', example: '811 01' }),
  HU: F({ zip: '^\\d{4}$', example: '1051' }),
  SI: F({ zip: '^(SI-)?\\d{4}$', example: '1000' }),
  HR: F({ zip: '^\\d{5}$', example: '10000' }),
  RO: F({ zip: '^\\d{6}$', example: '010011', labels: { region: 'County' }, rows: [['line1'], ['line2'], ['postal_code', 'city'], ['region']] }),
  BG: F({ zip: '^\\d{4}$', example: '1000' }),
  GR: F({ zip: '^\\d{3}\\s?\\d{2}$', zipFmt: 'se', example: '105 57' }),
  CY: F({ zip: '^\\d{4}$', example: '1010' }),
  MT: F({ zip: '^[A-Z]{3}\\s?\\d{2,4}$', zipFmt: 'mt', example: 'VLT 1117', rows: [['line1'], ['line2'], ['city'], ['postal_code']] }),
  EE: F({ zip: '^\\d{5}$', example: '10111' }),
  LV: F({ zip: '^(LV-)?\\d{4}$', zipFmt: 'lv', example: 'LV-1050' }),
  LT: F({ zip: '^(LT-)?\\d{5}$', zipFmt: 'lt', example: 'LT-01100' }),
  FR: F({ zip: '^\\d{2}\\s?\\d{3}$', zipFmt: 'fr', example: '75001' }),
  MC: F({ zip: '^980\\d{2}$', example: '98000' }),
  ES: F({ rows: [['line1'], ['line2'], ['postal_code', 'city'], ['region']], zip: '^\\d{5}$', example: '28013', labels: { region: 'Province' } }),
  PT: F({ zip: '^\\d{4}-?\\d{3}$', zipFmt: 'pt', example: '1100-148' }),
  IT: F({ rows: [['line1'], ['line2'], ['postal_code', 'city', 'region']], require: ['line1', 'city', 'postal_code', 'region'], zip: '^\\d{5}$', example: '00184', labels: { postal: 'CAP', region: 'Province (e.g. RM)' } }),
  GB: F({ rows: L.uk, zip: '^(GIR\\s?0AA|[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2})$', zipFmt: 'gb', example: 'SW1A 1AA', labels: { postal: 'Postcode', city: 'Town/City', region: 'County' } }),
  // Ireland: the county may be left out (An Post: the Eircode alone finds the address; 10 Dec 2026)
  IE: F({ rows: [['line1'], ['line2'], ['city', 'region'], ['postal_code']], require: ['line1', 'city'], zip: '^([AC-FHKNPRTV-Y]\\d{2}|D6W)\\s?[0-9AC-FHKNPRTV-Y]{4}$', zipFmt: 'ie', example: 'D02 X285', labels: { postal: 'Eircode', city: 'Town/City', region: 'County' }, regionList: 'IE' }),
  US: F({ rows: L.cityFirst, require: ['line1', 'city', 'region', 'postal_code'], zip: '^\\d{5}(-?\\d{4})?$', zipFmt: 'us', example: '95014', labels: { postal: 'ZIP code', region: 'State' }, regionList: 'US' }),
  CA: F({ rows: L.cityFirst, require: ['line1', 'city', 'region', 'postal_code'], zip: '^[ABCEGHJ-NPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z]\\s?\\d[ABCEGHJ-NPRSTV-Z]\\d$', zipFmt: 'ca', example: 'K1A 0B1', labels: { region: 'Province' }, regionList: 'CA' }),
  MX: F({ rows: [['line1'], ['line2'], ['district'], ['postal_code', 'city'], ['region']], require: ['line1', 'city', 'region', 'postal_code'], zip: '^\\d{5}$', example: '06600', labels: { district: 'Neighbourhood (colonia)', region: 'State' }, regionList: 'MX' }),
  BR: F({ rows: [['postal_code'], ['street_name', 'house_number'], ['line2'], ['district'], ['city', 'region']], require: ['street_name', 'house_number', 'district', 'city', 'region', 'postal_code'], zip: '^\\d{5}-?\\d{3}$', zipFmt: 'br', example: '01310-100', labels: { postal: 'CEP', district: 'Neighbourhood (bairro)', region: 'State', line2: 'Complement' }, regionList: 'BR' }),
  AR: F({ zip: '^([A-HJ-NP-Z])?\\d{4}([A-Z]{3})?$', example: 'C1425', labels: { region: 'Province' }, rows: [['line1'], ['line2'], ['postal_code', 'city'], ['region']] }),
  CL: F({ zip: '^\\d{7}$', example: '8320000', rows: [['line1'], ['line2'], ['district'], ['city', 'region'], ['postal_code']], require: ['line1', 'city', 'region'], labels: { district: 'Commune', region: 'Region' } }),
  CO: F({ zip: '^\\d{6}$', example: '110111', rows: [['line1'], ['line2'], ['city', 'region'], ['postal_code']], require: ['line1', 'city', 'region'], labels: { region: 'Department' } }),
  AU: F({ rows: L.cityFirst, require: ['line1', 'city', 'region', 'postal_code'], zip: '^\\d{4}$', example: '2000', labels: { postal: 'Postcode', city: 'Suburb', region: 'State' }, regionList: 'AU' }),
  NZ: F({ rows: [['line1'], ['line2'], ['district'], ['city', 'postal_code']], zip: '^\\d{4}$', example: '6011', labels: { district: 'Suburb', city: 'Town/City' } }),
  JP: F({ rows: [['postal_code'], ['region', 'city'], ['line1'], ['line2']], require: ['postal_code', 'region', 'city', 'line1'], zip: '^\\d{3}-?\\d{4}$', zipFmt: 'jp', example: '100-0001', labels: { region: 'Prefecture', city: 'City / ward', line1: 'Area, block and number', line2: 'Building, room' }, regionList: 'JP' }),
  KR: F({ rows: [['postal_code'], ['region', 'city'], ['line1'], ['line2']], require: ['postal_code', 'city', 'line1'], zip: '^\\d{5}$', example: '03051', labels: { region: 'Province' } }),
  CN: F({ rows: [['region', 'city', 'district'], ['line1'], ['line2'], ['postal_code']], require: ['region', 'city', 'line1'], zip: '^\\d{6}$', example: '100000', labels: { region: 'Province', district: 'District' } }),
  HK: F({ rows: [['line1'], ['line2'], ['district'], ['region']], require: ['line1', 'region'], labels: { district: 'District', region: 'Area' }, regionOptions: [['Hong Kong Island', 'Hong Kong Island'], ['Kowloon', 'Kowloon'], ['New Territories', 'New Territories']] }),
  TW: F({ zip: '^\\d{3}(\\d{2,3})?$', example: '100', rows: [['postal_code', 'region', 'city'], ['line1'], ['line2']], require: ['city', 'line1'], labels: { region: 'County / city', city: 'District' } }),
  SG: F({ rows: [['line1'], ['line2'], ['postal_code']], require: ['line1', 'postal_code'], zip: '^\\d{6}$', example: '238859' }),
  MY: F({ zip: '^\\d{5}$', example: '50450', rows: [['line1'], ['line2'], ['postal_code', 'city'], ['region']], require: ['line1', 'city', 'postal_code', 'region'], labels: { region: 'State' } }),
  TH: F({ zip: '^\\d{5}$', example: '10200', rows: [['line1'], ['line2'], ['district'], ['city', 'region'], ['postal_code']], labels: { district: 'Sub-district', city: 'District', region: 'Province' } }),
  ID: F({ zip: '^\\d{5}$', example: '10110', rows: [['line1'], ['line2'], ['city', 'region'], ['postal_code']], labels: { region: 'Province' } }),
  PH: F({ zip: '^\\d{4}$', example: '1000', rows: [['line1'], ['line2'], ['district'], ['postal_code', 'city'], ['region']], labels: { district: 'Barangay', region: 'Province' } }),
  VN: F({ rows: [['line1'], ['line2'], ['district'], ['city', 'region']], require: ['line1', 'city'], labels: { district: 'Ward', region: 'Province' } }),
  IN: F({ rows: L.cityFirst, require: ['line1', 'city', 'region', 'postal_code'], zip: '^\\d{6}$', example: '110001', labels: { postal: 'PIN code', region: 'State' }, regionList: 'IN' }),
  PK: F({ zip: '^\\d{5}$', example: '44000', rows: [['line1'], ['line2'], ['city', 'postal_code']] }),
  AE: F({ rows: [['line1'], ['line2'], ['district'], ['region']], require: ['line1', 'region'], labels: { district: 'Area', region: 'Emirate' }, regionList: 'AE' }),
  SA: F({ zip: '^\\d{5}(-?\\d{4})?$', example: '11564', rows: [['line1'], ['line2'], ['district'], ['city', 'postal_code']], labels: { district: 'District' } }),
  QA: F({ rows: [['line1'], ['line2'], ['city']], require: ['line1', 'city'] }),
  IL: F({ zip: '^\\d{5}(\\d{2})?$', example: '6100000' }),
  TR: F({ zip: '^\\d{5}$', example: '34000', rows: [['line1'], ['line2'], ['postal_code', 'district'], ['city']], labels: { district: 'District', city: 'Province / city' } }),
  EG: F({ zip: '^\\d{5}$', example: '11511', rows: [['line1'], ['line2'], ['city', 'region'], ['postal_code']], require: ['line1', 'city'], labels: { region: 'Governorate' } }),
  MA: F({ zip: '^\\d{5}$', example: '20000' }),
  NG: F({ zip: '^\\d{6}$', example: '100001', rows: [['line1'], ['line2'], ['city', 'postal_code'], ['region']], require: ['line1', 'city', 'region'], labels: { region: 'State' } }),
  KE: F({ zip: '^\\d{5}$', example: '00100', rows: [['line1'], ['line2'], ['city'], ['postal_code']], require: ['line1', 'city'] }),
  ZA: F({ zip: '^\\d{4}$', example: '2196', rows: [['line1'], ['line2'], ['district'], ['city', 'postal_code'], ['region']], labels: { district: 'Suburb', region: 'Province' } }),
  UA: F({ zip: '^\\d{5}$', example: '01001', rows: [['line1'], ['line2'], ['city', 'region'], ['postal_code']], labels: { region: 'Oblast' } }),
  RS: F({ zip: '^\\d{5,6}$', example: '11000' }),
  CW: F({ rows: [['line1'], ['line2'], ['city']], require: ['line1', 'city'] }),
  AW: F({ rows: [['line1'], ['line2'], ['city']], require: ['line1', 'city'] }),
  SR: F({ rows: [['line1'], ['line2'], ['city', 'region']], require: ['line1', 'city'], labels: { region: 'District' } }),
};

// Every other country and territory (10 Dec 2026), after Google's address metadata and the UPU's addressing guide:
// where the postal code stands, its pattern and an example, and options.
//   pf: the postal code before the city ("1000 Skopje"); cf: the city, then the postal code ("Kathmandu 44600");
//   pl: the postal code on a line of its own; uk: the British way (Town/City, Postcode); us: US territories (ZIP code)
//   options: opt = the postal code may be left empty; region = the name of an (optional) region field, regionReq = it
//   is required; prefix = written before a postal code typed as digits only ("MD-2012"); fmt = see normalizePostal
const P = {
  AD: ['pf', 'AD\\d{3}', 'AD500', { prefix: 'AD' }], AL: ['pf', '\\d{4}', '1001'], AM: ['pf', '(37)?\\d{4}', '0010', { region: 'Province' }],
  AX: ['pf', '22\\d{3}', '22100'], AZ: ['pf', '(AZ\\s?)?\\d{4}', 'AZ 1000', { prefix: 'AZ ' }], BA: ['pf', '\\d{5}', '71000'],
  BL: ['pf', '9[78][01]\\d{2}', '97133'], BY: ['pf', '\\d{6}', '220050', { region: 'Region' }], CV: ['pf', '\\d{4}', '7600', { region: 'Island' }],
  DO: ['pf', '\\d{5}', '10101'], DZ: ['pf', '\\d{5}', '16000'], EC: ['pf', '\\d{6}', '170150'], EH: ['pf', '\\d{5}', '70000'],
  ET: ['pf', '\\d{4}', '1000'], FO: ['pf', '(FO-?)?\\d{3}', '100'], GE: ['pf', '\\d{4}', '0105'], GF: ['pf', '9[78]3\\d{2}', '97300'],
  GL: ['pf', '39\\d{2}', '3900'], GN: ['pf', '\\d{3}', '001'], GP: ['pf', '9[78][01]\\d{2}', '97100'], GT: ['pf', '\\d{5}', '01001'],
  GW: ['pf', '\\d{4}', '1000'], HT: ['pf', '(HT)?\\d{4}', '6110'], KG: ['pf', '\\d{6}', '720001'], KW: ['pf', '\\d{5}', '13001'],
  KZ: ['pf', '[A-Z0-9]{6,7}', '050000', { opt: true, region: 'Region' }], LA: ['pf', '\\d{5}', '01160'], LR: ['pf', '\\d{4}', '1000'],
  MD: ['pf', '(MD-?)?\\d{4}', 'MD-2012', { prefix: 'MD-' }], ME: ['pf', '8\\d{4}', '81000'], MF: ['pf', '9[78][01]\\d{2}', '97150'],
  MG: ['pf', '\\d{3}', '101'], MK: ['pf', '\\d{4}', '1000'], MQ: ['pf', '9[78]2\\d{2}', '97200'], MU: ['pf', '\\d{3}(\\d{2}|[A-Z]{2}\\d{3})', '11302'],
  MZ: ['pf', '\\d{4}', '1100', { region: 'Province' }], NC: ['pf', '988\\d{2}', '98800'], NE: ['pf', '\\d{4}', '8001'],
  NI: ['pf', '\\d{5}', '11001', { opt: true, region: 'Department' }], OM: ['pf', '(PC\\s?)?\\d{3}', '112'], PF: ['pf', '987\\d{2}', '98714', { region: 'Island' }],
  PM: ['pf', '9[78]5\\d{2}', '97500'], PY: ['pf', '\\d{4}', '1209'], RE: ['pf', '9[78]4\\d{2}', '97400'], SJ: ['pf', '\\d{4}', '9170'],
  SM: ['pf', '4789\\d', '47890'], SN: ['pf', '\\d{5}', '10200'], SV: ['pf', '(CP\\s?)?[1-3][1-7][0-2]\\d', '1101', { opt: true, region: 'Department' }],
  TJ: ['pf', '\\d{6}', '734000'], TM: ['pf', '7\\d{5}', '744000'], TN: ['pf', '\\d{4}', '1000'], TZ: ['pf', '\\d{4,5}', '11101', { opt: true }],
  UY: ['pf', '\\d{5}', '11000', { region: 'Department' }], UZ: ['pf', '\\d{6}', '100000', { region: 'Region' }], VA: ['pf', '00120', '00120'],
  WF: ['pf', '986\\d{2}', '98600'], XK: ['pf', '[1-7]\\d{4}', '10000'], YT: ['pf', '976\\d{2}', '97600'], ZM: ['pf', '\\d{5}', '10101'],
  BB: ['cf', 'BB\\d{5}', 'BB11000', { opt: true, prefix: 'BB', region: 'Parish' }], BD: ['cf', '\\d{4}', '1000'], BH: ['cf', '\\d{3,4}', '317'],
  BM: ['cf', '[A-Z]{2}\\s?([A-Z]{2}|\\d{2})', 'HM 12'], BN: ['cf', '[A-Z]{2}\\s?\\d{4}', 'BS8811'], BT: ['cf', '\\d{5}', '11001'],
  CC: ['cf', '6799', '6799'], CX: ['cf', '6798', '6798'], HM: ['cf', '7151', '7151'], NF: ['cf', '2899', '2899'], JO: ['cf', '\\d{5}', '11118'],
  KH: ['cf', '\\d{5,6}', '120101'], LB: ['cf', '\\d{4}(\\s?\\d{4})?', '1107 2810', { opt: true }], LS: ['cf', '\\d{3}', '100'], MM: ['cf', '\\d{5}', '11181'],
  MV: ['cf', '\\d{5}', '20026'], NP: ['cf', '\\d{5}', '44600'], PE: ['cf', '\\d{5}', '15001', { region: 'Region' }], PG: ['cf', '\\d{3}', '111', { region: 'Province' }],
  SO: ['cf', '[A-Z]{2}\\s?\\d{5}', 'JH 09010', { opt: true, region: 'Region' }], VC: ['cf', '(VC\\s?)?\\d{4}', 'VC0100', { prefix: 'VC' }],
  VE: ['cf', '\\d{4}(-?[A-Z])?', '1010', { region: 'State' }],
  AF: ['pl', '\\d{4}', '1001'], AI: ['pl', '(AI-?)?2640', 'AI-2640', { prefix: 'AI-' }], CR: ['pl', '\\d{5}', '10101', { region: 'Province' }],
  CU: ['pl', '\\d{5}', '10400', { region: 'Province' }], HN: ['pl', '\\d{5}', '11101', { opt: true, region: 'Department' }],
  IQ: ['pl', '\\d{5}', '10001', { region: 'Governorate' }], IR: ['pl', '\\d{5}-?\\d{5}', '11936-12345', { region: 'Province' }],
  KY: ['pl', 'KY\\d-\\d{4}', 'KY1-1100', { region: 'Island' }], LK: ['pl', '\\d{5}', '00100'], MN: ['pl', '\\d{5}', '14200', { region: 'Province' }],
  MS: ['pl', 'MSR\\s?\\d{4}', 'MSR 1110', { opt: true }], NA: ['pl', '\\d{5}', '10001', { opt: true }],
  RU: ['pl', '\\d{6}', '125009', { region: 'Region', regionReq: true }], SD: ['pl', '\\d{5}', '11111'], SZ: ['pl', '[HLMS]\\d{3}', 'H100'],
  TT: ['pl', '\\d{6}', '120110', { opt: true }], VG: ['pl', 'VG\\s?\\d{4}', 'VG1110', { prefix: 'VG' }],
  GG: ['uk', 'GY\\d[\\dA-Z]?\\s?\\d[ABD-HJLN-UW-Z]{2}', 'GY1 1AA', { fmt: 'gb' }], JE: ['uk', 'JE\\d[\\dA-Z]?\\s?\\d[ABD-HJLN-UW-Z]{2}', 'JE2 3AB', { fmt: 'gb' }],
  IM: ['uk', 'IM\\d[\\dA-Z]?\\s?\\d[ABD-HJLN-UW-Z]{2}', 'IM1 1AD', { fmt: 'gb' }], GI: ['uk', 'GX11\\s?1AA', 'GX11 1AA', { fmt: 'gb' }],
  FK: ['uk', 'FIQQ\\s?1ZZ', 'FIQQ 1ZZ', { fmt: 'gb' }], GS: ['uk', 'SIQQ\\s?1ZZ', 'SIQQ 1ZZ', { fmt: 'gb' }], IO: ['uk', 'BBND\\s?1ZZ', 'BBND 1ZZ', { fmt: 'gb' }],
  PN: ['uk', 'PCRN\\s?1ZZ', 'PCRN 1ZZ', { fmt: 'gb' }], SH: ['uk', '(ASCN|STHL|TDCU)\\s?1ZZ', 'STHL 1ZZ', { fmt: 'gb' }], TC: ['uk', 'TKCA\\s?1ZZ', 'TKCA 1ZZ', { fmt: 'gb' }],
  AS: ['us', '96799(-?\\d{4})?', '96799'], FM: ['us', '9694[1-4](-?\\d{4})?', '96941'], GU: ['us', '969([12]\\d|3[12])(-?\\d{4})?', '96910'],
  MH: ['us', '969[67]\\d(-?\\d{4})?', '96960'], MP: ['us', '9695[0-2](-?\\d{4})?', '96950'], PR: ['us', '00[679]\\d{2}(-?\\d{4})?', '00901'],
  PW: ['us', '969(39|40)(-?\\d{4})?', '96940'], UM: ['us', '96898(-?\\d{4})?', '96898'], VI: ['us', '008([0-4]\\d|5[01])(-?\\d{4})?', '00802'],
};
// countries without postal codes: no postal code field at all ([code, region label, region required])
const NO_POSTAL = [['AG'], ['AO'], ['AQ'], ['BF'], ['BI'], ['BJ'], ['BO', 'Department'], ['BQ'], ['BS', 'Island'], ['BV'], ['BW'], ['BZ'], ['CD'], ['CF'],
  ['CG'], ['CI'], ['CK'], ['CM'], ['DJ'], ['DM'], ['ER'], ['FJ'], ['GA'], ['GD'], ['GH', 'Region'], ['GM'], ['GQ'], ['GY'], ['JM', 'Parish', true], ['KI', 'Island'],
  ['KM'], ['KN', 'Island'], ['KP'], ['LC'], ['LY'], ['ML'], ['MO'], ['MR'], ['MW'], ['NR', 'District'], ['NU'], ['PA', 'Province'], ['PS'], ['RW'], ['SB'],
  ['SC'], ['SL'], ['SS'], ['ST'], ['SX'], ['SY'], ['TD'], ['TF'], ['TG'], ['TK'], ['TL'], ['TO'], ['TV', 'Island'], ['UG'], ['VU'], ['WS'], ['YE'], ['ZW']];
function fromTable(lay, zip, example, o = {}) {
  const reg = o.region ? [['region']] : [];
  const rows = lay === 'pf' ? [['line1'], ['line2'], ['postal_code', 'city'], ...reg]
    : lay === 'cf' || lay === 'us' ? [['line1'], ['line2'], ['city', 'postal_code'], ...reg]
      : lay === 'none' ? [['line1'], ['line2'], ['city'], ...reg]
        : [['line1'], ['line2'], ['city'], ...reg, ['postal_code']]; // pl, uk
  const require = ['line1', 'city', ...(o.opt || lay === 'none' ? [] : ['postal_code']), ...(o.regionReq ? ['region'] : [])];
  const labels = { ...(lay === 'uk' ? { postal: 'Postcode', city: 'Town/City' } : lay === 'us' ? { postal: 'ZIP code' } : {}), ...(o.region ? { region: o.region } : {}) };
  return F({ rows, require, labels, ...(zip ? { zip: `^(?:${zip})$`, example } : {}), ...(o.fmt || lay === 'us' ? { zipFmt: o.fmt || 'us' } : {}), ...(o.prefix ? { prefix: o.prefix } : {}) });
}
for (const [cc, [lay, zip, example, o]] of Object.entries(P)) if (!FORMATS[cc]) FORMATS[cc] = fromTable(lay, zip, example, o);
for (const [cc, region, req] of NO_POSTAL) if (!FORMATS[cc]) FORMATS[cc] = fromTable('none', '', '', { region, regionReq: !!req });

// a country we know nothing about: the postal code is asked but not required, and a region may be given
const DEFAULT = F({ rows: [['line1'], ['line2'], ['postal_code', 'city'], ['region']], require: ['line1', 'city'], labels: { region: 'State / province / region' } });

const FIELDS = ['street_name', 'house_number', 'house_addition', 'line1', 'line2', 'district', 'city', 'region', 'postal_code'];
const BASE_LABELS = { street_name: 'Street', house_number: 'House number', house_addition: 'Addition', line1: 'Address', line2: 'Apartment, suite, building (optional)',
  district: 'District', city: 'City', region: 'State / province', postal: 'Postal code' };
const AUTOCOMPLETE = { street_name: 'address-line1', line1: 'address-line1', line2: 'address-line2', district: 'address-level3', city: 'address-level2', region: 'address-level1', postal_code: 'postal-code' };

// the format of a country, ready for the browser: rows, labels, required fields, the postal code pattern and example,
// and the list of regions when there is one
function format(cc) {
  const code = String(cc || '').toUpperCase();
  const f = FORMATS[code] || DEFAULT;
  const labels = { ...BASE_LABELS, ...f.labels };
  const out = { country: code, rows: f.rows, require: f.require, labels: { ...labels, postal_code: labels.postal }, zip: f.zip || '', example: f.example || '', autocomplete: AUTOCOMPLETE };
  if (f.regionList) out.regions = REGIONS[f.regionList];
  else if (f.regionOptions) out.regions = f.regionOptions;
  return out;
}
const formats = (countries) => Object.fromEntries((countries || []).map((c) => [String(c).toUpperCase(), format(c)]));
// does the country use postal codes? (Hong Kong, the Emirates, Ireland's optional Eircode … see NO_POSTAL)
const hasPostal = (cc) => format(cc).rows.some((r) => r.includes('postal_code'));
// The format without what every country shares (10 Dec 2026): the labels only where they differ from BASE_LABELS
// (merge with labels()) and no autocomplete map, so a checkout offering every country stays small. The browser
// merges them back (public/shop/shop.js fmtOf, public/shop/address.js).
function compact(cc) {
  const f = format(cc), own = (FORMATS[String(cc || '').toUpperCase()] || DEFAULT).labels || {};
  const labels = {};
  for (const [k, v] of Object.entries(own)) labels[k === 'postal' ? 'postal_code' : k] = v;
  const out = { rows: f.rows, require: f.require, labels, zip: f.zip, example: f.example };
  if (f.regions) out.regions = f.regions;
  return out;
}
// the labels every country shares (postal_code included), for compact()
const labels = () => { const l = { ...BASE_LABELS, postal_code: BASE_LABELS.postal }; delete l.postal; return l; };
// a format with its labels translated (T: the site's translator)
const localize = (f, T) => ({ ...f, labels: Object.fromEntries(Object.entries(f.labels || {}).map(([k, v]) => [k, T(v)])) });

// postal codes written the local way
function normalizePostal(cc, v) {
  let s = String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const f = FORMATS[String(cc || '').toUpperCase()] || {};
  const bare = s.replace(/[\s-]/g, '');
  switch (f.zipFmt) {
    case 'nl': if (/^\d{4}[A-Z]{2}$/.test(bare)) s = bare.slice(0, 4) + ' ' + bare.slice(4); break;
    case 'gb': if (/^[A-Z0-9]{5,7}$/.test(bare)) s = bare.slice(0, -3) + ' ' + bare.slice(-3); break;
    case 'ie': if (/^[A-Z0-9]{7}$/.test(bare)) s = bare.slice(0, 3) + ' ' + bare.slice(3); break;
    case 'ca': if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(bare)) s = bare.slice(0, 3) + ' ' + bare.slice(3); break;
    case 'se': if (/^\d{5}$/.test(bare)) s = bare.slice(0, 3) + ' ' + bare.slice(3); break;
    case 'fr': if (/^\d{5}$/.test(bare)) s = bare; break;
    case 'pl': if (/^\d{5}$/.test(bare)) s = bare.slice(0, 2) + '-' + bare.slice(2); break;
    case 'pt': if (/^\d{7}$/.test(bare)) s = bare.slice(0, 4) + '-' + bare.slice(4); break;
    case 'br': if (/^\d{8}$/.test(bare)) s = bare.slice(0, 5) + '-' + bare.slice(5); break;
    case 'jp': if (/^\d{7}$/.test(bare)) s = bare.slice(0, 3) + '-' + bare.slice(3); break;
    case 'us': if (/^\d{9}$/.test(bare)) s = bare.slice(0, 5) + '-' + bare.slice(5); break;
    case 'mt': if (/^[A-Z]{3}\d{2,4}$/.test(bare)) s = bare.slice(0, 3) + ' ' + bare.slice(3); break;
    case 'lu': if (/^\d{4}$/.test(bare)) s = 'L-' + bare; else if (/^L\d{4}$/.test(bare)) s = 'L-' + bare.slice(1); break;
    case 'lv': if (/^\d{4}$/.test(bare)) s = 'LV-' + bare; else if (/^LV\d{4}$/.test(bare)) s = 'LV-' + bare.slice(2); break;
    case 'lt': if (/^\d{5}$/.test(bare)) s = 'LT-' + bare; else if (/^LT\d{5}$/.test(bare)) s = 'LT-' + bare.slice(2); break;
    default: break;
  }
  // a code typed as digits only gets its country's letters ("2012" → "MD-2012", "500" → "AD500")
  if (f.prefix && /^\d+$/.test(bare)) s = f.prefix + bare;
  return s;
}

// The posted address fields of a country → the address an order keeps, and the problems with it
// ({ field, message, args }). Without the split fields (older browsers, the API, saved addresses) street is used as is.
function compose(cc, input = {}) {
  const country = String(cc || '').toUpperCase();
  const f = format(country);
  const v = {};
  for (const k of FIELDS) v[k] = String(input[k] ?? '').trim().replace(/\s+/g, ' ').slice(0, 150);
  const errors = [];
  const shown = new Set(f.rows.flat());
  const split = shown.has('street_name');
  // a plain "street" (saved addresses, the API) fills the first line
  if (!split && !v.line1 && input.street) v.line1 = String(input.street).trim().slice(0, 150);
  if (split && !v.street_name && input.street) {
    const m = /^(.*?)[\s,]+(\d{1,6})\s*[-\s/]?\s*([A-Za-z0-9]{0,6})\s*$/.exec(String(input.street).trim());
    if (m) { v.street_name = m[1]; v.house_number = m[2]; v.house_addition = v.house_addition || m[3]; } else v.street_name = String(input.street).trim().slice(0, 150);
  }
  if (v.postal_code) v.postal_code = normalizePostal(country, v.postal_code);
  for (const k of f.require) if (!v[k]) errors.push({ field: k, message: 'Enter your {}', args: [f.labels[k] || k] });
  if (v.postal_code && f.zip && !new RegExp(f.zip, 'i').test(v.postal_code)) errors.push({ field: 'postal_code', message: 'Enter a valid {}, like {}', args: [f.labels.postal_code, f.example] });
  if (split && v.house_number && !/^\d{1,6}[A-Za-z]?$/.test(v.house_number)) errors.push({ field: 'house_number', message: 'Enter the house number in digits' });
  if (f.regions && v.region && !f.regions.some(([code, name]) => code === v.region || name.toLowerCase() === v.region.toLowerCase())) errors.push({ field: 'region', message: 'Choose your {}', args: [f.labels.region] });
  if (f.regions && v.region) { const hit = f.regions.find(([code, name]) => name.toLowerCase() === v.region.toLowerCase()); if (hit) v.region = hit[0]; }
  const add = v.house_addition ? (/^\d/.test(v.house_addition) ? '-' : (country === 'NL' ? '' : ' ')) + v.house_addition.toUpperCase() : '';
  const street = split ? `${v.street_name} ${v.house_number}${add}`.trim() : v.line1;
  return {
    address: { street, address2: v.line2, district: v.district, city: v.city, region: v.region, postal_code: v.postal_code, country,
      ...(split ? { street_name: v.street_name, house_number: v.house_number, house_addition: v.house_addition } : {}) },
    errors,
  };
}

// the rows of a country's form, filled in with an address: one line per row, "City, Region" where both share a row
// (10 Dec 2026: every country without a written-out rule below follows its own form)
function rowLines(rows, a) {
  const val = { line1: a.street, line2: a.address2, district: a.district, city: a.city, region: a.region, postal_code: a.postal_code };
  return rows.map((row) => row.reduce((s, k, i) => (val[k] ? s + (s ? (k === 'region' && row[i - 1] === 'city' && row[0] !== 'postal_code' ? ', ' : ' ') : '') + val[k] : s), '')).filter(Boolean);
}
// the lines of an address as it is written in its country (for the order page, emails and labels)
function lines(a) {
  if (!a) return [];
  const cc = String(a.country || '').toUpperCase();
  const pc = a.postal_code || '', city = a.city || '', reg = a.region || '';
  const out = [a.street, a.address2, a.district].filter(Boolean);
  if (['US', 'CA', 'AU', 'IN'].includes(cc)) out.push([city, [reg, pc].filter(Boolean).join(' ')].filter(Boolean).join(', '));
  else if (cc === 'GB' || cc === 'IE') { out.push(city); if (reg) out.push(reg); if (pc) out.push(pc); }
  else if (cc === 'JP' || cc === 'KR' || cc === 'CN') return [pc ? (cc === 'JP' ? '〒' : '') + pc : '', [reg, city].filter(Boolean).join(' '), ...out].filter(Boolean);
  else if (FORMATS[cc] && !FORMATS[cc].rows.some((r) => r.includes('street_name'))) return rowLines(FORMATS[cc].rows, a);
  else { out.push([pc, city].filter(Boolean).join(' ')); if (reg) out.push(reg); }
  return out.filter(Boolean);
}

module.exports = { FORMATS, REGIONS, FIELDS, AUTOCOMPLETE, format, formats, compact, labels, localize, hasPostal, normalizePostal, compose, lines };
