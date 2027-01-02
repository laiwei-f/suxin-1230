import {
  BookData,
  EntityCalendar,
  EntityCategory,
  EntityDomainMode,
  EntityExperienceItem,
  EntityPlaceAffiliationItem,
  EntityPlaceChangeItem,
  EntityRelationItem,
  UserEntityMark,
} from '../types/reader';

export const ENTITY_CALENDARS: { value: EntityCalendar; label: string }[] = [
  { value: '', label: '未注明历法' },
  { value: '公历', label: '公历' },
  { value: '农历', label: '农历' },
  { value: '年号纪年', label: '年号纪年' },
  { value: '干支纪年', label: '干支纪年' },
  { value: '其他', label: '其他历法' },
];

export function normalizeCalendar(val: unknown): EntityCalendar {
  const s = String(val || '').trim();
  if (s === '公历' || s === '农历' || s === '年号纪年' || s === '干支纪年' || s === '其他') {
    return s;
  }
  return '';
}

export function normalizeDomainMode(val: unknown): EntityDomainMode {
  return val === 'fiction' ? 'fiction' : 'classic';
}

export function normalizeEntityCategory(val: unknown): EntityCategory {
  if (val === 'place') return 'place';
  if (val === 'term') return 'term';
  if (val === 'period') return 'period';
  return 'person';
}

export const MAX_ENTITY_EXPERIENCES = 60;
export const MAX_ENTITY_RELATIONS = 60;
export const MAX_ENTITY_PLACE_CHANGES = 60;
export const MAX_ENTITY_PLACE_AFFILIATIONS = 60;

export function normalizeExperiences(val: unknown): EntityExperienceItem[] {
  if (!Array.isArray(val)) return [];
  const out: EntityExperienceItem[] = [];
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const time = String(item.time || '').trim().slice(0, 40);
    const place = String(item.place || '').trim().slice(0, 60);
    const event = String(item.event || '').trim().slice(0, 240);
    if (!time && !place && !event) continue;
    out.push(place ? { time, place, event } : { time, event });
    if (out.length >= MAX_ENTITY_EXPERIENCES) break;
  }
  return out;
}

export function normalizeRelations(val: unknown): EntityRelationItem[] {
  if (!Array.isArray(val)) return [];
  const out: EntityRelationItem[] = [];
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const target = String(item.target || '').trim().slice(0, 60);
    const type = String(item.type || '').trim().slice(0, 40);
    const note = String(item.note || '').trim().slice(0, 160);
    if (!target && !type && !note) continue;
    out.push(note ? { target, type, note } : { target, type });
    if (out.length >= MAX_ENTITY_RELATIONS) break;
  }
  return out;
}

export function normalizePlaceChanges(val: unknown): EntityPlaceChangeItem[] {
  if (!Array.isArray(val)) return [];
  const out: EntityPlaceChangeItem[] = [];
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const time = String(item.time || '').trim().slice(0, 40);
    const nameOrStatus = String(item.nameOrStatus || '').trim().slice(0, 60);
    const event = String(item.event || '').trim().slice(0, 240);
    if (!time && !nameOrStatus && !event) continue;
    out.push(nameOrStatus ? { time, nameOrStatus, event } : { time, event });
    if (out.length >= MAX_ENTITY_PLACE_CHANGES) break;
  }
  return out;
}

export function normalizePlaceAffiliations(val: unknown): EntityPlaceAffiliationItem[] {
  if (!Array.isArray(val)) return [];
  const out: EntityPlaceAffiliationItem[] = [];
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const parent = String(item.parent || '').trim().slice(0, 60);
    const period = String(item.period || '').trim().slice(0, 40);
    const note = String(item.note || '').trim().slice(0, 160);
    if (!parent && !period && !note) continue;
    out.push({
      parent,
      ...(period ? { period } : {}),
      ...(note ? { note } : {}),
    });
    if (out.length >= MAX_ENTITY_PLACE_AFFILIATIONS) break;
  }
  return out;
}

export const PERSON_RELATION_PRESETS = [
  '父子',
  '母子',
  '夫妻',
  '兄弟',
  '姐妹',
  '家族成员',
  '师徒',
  '君臣',
  '上司',
  '下属',
  '同僚',
  '好友',
  '盟友',
  '恋人',
  '对手',
  '仇敌',
];

export function guessBookDomainMode(book?: BookData | null): EntityDomainMode {
  if (!book) return 'classic';
  if (!book.isCustom) return 'classic';
  const hay = `${book.title} ${book.era} ${book.authorLine} ${book.description}`;
  if (
    /先秦|秦汉|三国|魏晋|南北朝|隋唐|宋元|明清|文言|古籍|史记|资治通鉴|论语|诗经|春秋|左传/.test(
      hay
    )
  ) {
    return 'classic';
  }
  return 'fiction';
}

export function formatCalendarLabel(calendar?: EntityCalendar, calendarDetail?: string): string {
  const cal = normalizeCalendar(calendar);
  const detail = (calendarDetail || '').trim();
  if (cal === '其他') return detail || '其他历法';
  if (!cal) return detail || '';
  return detail ? `${cal}·${detail}` : cal;
}

function formatYearPart(raw?: string, era?: string, calendar?: EntityCalendar): string {
  const s = (raw || '').trim();
  const e = (era || '').trim();

  if (!s && !e) return '';
  if (s === '?' || s === '？') return e ? `${e}?` : '?';

  if (calendar === '公历') {
    const cleanNum = s.replace(/^公元前?\s*/, '');
    if (!cleanNum) return e;
    const prefix = e === '公元前' && !/^前|^-/.test(cleanNum) ? '公元前' : e === '公元' ? '' : '';
    const base = /年$/.test(cleanNum) ? cleanNum : `${cleanNum}年`;
    return `${prefix}${base}`;
  }

  if (calendar === '年号纪年') {
    const cleanEra = e === '公元' || e === '公元前' ? '' : e;
    const yr = !s ? '' : /年$/.test(s) ? s : `${s}年`;
    return `${cleanEra}${yr}`;
  }

  if (calendar === '干支纪年') {
    const cleanEra = e === '公元' || e === '公元前' ? '' : e;
    const yr = !s ? '' : /年$/.test(s) ? s : `${s}年`;
    if (cleanEra && yr) return `${yr}（${cleanEra}）`;
    return yr || cleanEra;
  }

  const yr = !s
    ? ''
    : /年$/.test(s)
      ? s
      : /^[\-−]?\d+$/.test(s) || /^前\d+$/.test(s) || /^公元前?\d+$/.test(s)
        ? `${s}年`
        : s;
  return [e, yr].filter(Boolean).join('');
}

function formatMonthPart(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/月$/.test(s)) return s;
  if (/^\d+$/.test(s)) return `${Number(s)}月`;
  return s;
}

function formatDayPart(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/[日号]$/.test(s)) return s;
  if (/^\d+$/.test(s)) return `${Number(s)}日`;
  return s;
}

export function formatLifeDate(
  year?: string,
  month?: string,
  day?: string,
  era?: string,
  calendar?: EntityCalendar
): string {
  const y = formatYearPart(year, era, calendar);
  const m = formatMonthPart(month);
  const d = formatDayPart(day);
  if (!y && !m && !d) return '';
  return [y, m, d].filter(Boolean).join('');
}

export function buildCompactYearToken(
  year?: string,
  month?: string,
  day?: string,
  era?: string,
  calendar?: EntityCalendar
): string {
  const y = (year || '').trim().replace(/年$/, '');
  const m = (month || '').trim().replace(/月$/, '');
  const d = (day || '').trim().replace(/[日号]$/, '');
  const e = (era || '').trim();

  if (y) {
    if (calendar === '公历' && e === '公元前' && !/^前|^-/.test(y)) {
      return `前${y}`;
    }
    if (calendar === '年号纪年' && e) {
      return `${e}${y}`.slice(0, 20);
    }
    if (m && d && /^\d+$/.test(y) && /^\d+$/.test(m) && /^\d+$/.test(d)) {
      return `${y}.${m}.${d}`;
    }
    return y;
  }
  if (e && (m || d)) {
    return `${e}${[formatMonthPart(m), formatDayPart(d)].filter(Boolean).join('')}`;
  }
  if (m || d) {
    return [formatMonthPart(m), formatDayPart(d)].filter(Boolean).join('');
  }
  return e;
}

export function buildInlineLifeSpanText(input: {
  calendar?: EntityCalendar;
  birthEra?: string;
  birthYear?: string;
  birthMonth?: string;
  birthDay?: string;
  deathEra?: string;
  deathYear?: string;
  deathMonth?: string;
  deathDay?: string;
}): string {
  const bToken = buildCompactYearToken(
    input.birthYear,
    input.birthMonth,
    input.birthDay,
    input.birthEra,
    input.calendar
  );
  const dToken = buildCompactYearToken(
    input.deathYear,
    input.deathMonth,
    input.deathDay,
    input.deathEra,
    input.calendar
  );

  if (bToken && dToken) {
    return `${bToken}-${dToken}`.slice(0, 60);
  }
  if (bToken) {
    return `生于${bToken}`.slice(0, 60);
  }
  if (dToken) {
    return `卒于${dToken}`.slice(0, 60);
  }
  return '';
}

export function getPersonStatusNote(
  mark: Pick<
    UserEntityMark,
    | 'category'
    | 'subLabel'
    | 'calendar'
    | 'birthEra'
    | 'birthYear'
    | 'birthMonth'
    | 'birthDay'
    | 'deathEra'
    | 'deathYear'
    | 'deathMonth'
    | 'deathDay'
  >
): string {
  const raw = (mark.subLabel || '').trim();
  if (!raw || mark.category !== 'person') return raw;
  if (hasAnyLifeDate(mark)) {
    const bToken = buildCompactYearToken(
      mark.birthYear,
      mark.birthMonth,
      mark.birthDay,
      mark.birthEra,
      mark.calendar
    );
    const dToken = buildCompactYearToken(
      mark.deathYear,
      mark.deathMonth,
      mark.deathDay,
      mark.deathEra,
      mark.calendar
    );
    const legacy = `${bToken || '?'} - ${dToken || '?'}`;
    const compact = bToken && dToken ? `${bToken}-${dToken}` : '';
    if (
      raw === legacy ||
      (compact && raw === compact) ||
      (bToken && (raw === bToken || raw === `生于${bToken}`)) ||
      (dToken && (raw === dToken || raw === `卒于${dToken}`))
    ) {
      return '';
    }
  }
  return raw;
}

export function getEntityInlineDisplayText(
  mark: Pick<
    UserEntityMark,
    | 'category'
    | 'domainMode'
    | 'subLabel'
    | 'courtesyName'
    | 'calendar'
    | 'birthEra'
    | 'birthYear'
    | 'birthMonth'
    | 'birthDay'
    | 'deathEra'
    | 'deathYear'
    | 'deathMonth'
    | 'deathDay'
  >
): string {
  if (mark.category === 'place' || mark.category === 'term' || mark.category === 'period') {
    return (mark.subLabel || '').trim();
  }

  const mode = normalizeDomainMode(mark.domainMode);
  const lifeSpan = buildInlineLifeSpanText(mark);
  const rawSub = (mark.subLabel || '').trim();
  const legacyYearFallback =
    !lifeSpan && rawSub && /^(?:公元)?前?\d{1,4}(?:\.\d{1,2}){0,2}(?:\s*[-–—~至]\s*(?:(?:公元)?前?\d{1,4}(?:\.\d{1,2}){0,2}|\?))?$/.test(rawSub)
      ? rawSub
      : '';

  if (mode === 'fiction') {
    return lifeSpan || legacyYearFallback;
  }

  const courtesy = (mark.courtesyName || '').trim();
  const resolvedLife = lifeSpan || legacyYearFallback;
  if (courtesy && resolvedLife) {
    return `${courtesy} · ${resolvedLife}`;
  }
  if (resolvedLife) return resolvedLife;
  if (courtesy) return courtesy;
  return '';
}

/**
 * Parse a year/era string (e.g. "前445", "公元前396年", "-202", "1881") into a signed integer for chronological sorting.
 */
export function parseNumericYear(raw?: string, era?: string): number | null {
  const s = (raw || '').trim();
  const e = (era || '').trim();

  if (e === '公元前' && /^\d+$/.test(s)) {
    return -Number(s);
  }
  if (e && /前\s*\d+/.test(e)) {
    const m = e.match(/前\s*(\d+)/);
    if (m) return -Number(m[1]);
  }

  if (!s || s === '?' || s === '？') return null;
  const bceMatch = s.match(/^(?:公元)?前\s*(\d+)/);
  if (bceMatch) return -Number(bceMatch[1]);
  const negMatch = s.match(/^[\-−]\s*(\d+)/);
  if (negMatch) return -Number(negMatch[1]);
  const ceMatch = s.match(/^(?:公元)?\s*(\d{1,4})/);
  if (ceMatch) return Number(ceMatch[1]);
  return null;
}

export function extractLifeSortYears(item: {
  birthEra?: string;
  birthYear?: string;
  deathEra?: string;
  deathYear?: string;
  subLabel?: string;
}): { birthSortYear: number | null; deathSortYear: number | null } {
  let birthSortYear = parseNumericYear(item.birthYear, item.birthEra);
  let deathSortYear = parseNumericYear(item.deathYear, item.deathEra);

  if (birthSortYear === null && deathSortYear === null && item.subLabel) {
    const sub = item.subLabel.trim();
    const pair = sub.split(/\s*[-–—~至]\s*/);
    if (pair.length >= 2) {
      birthSortYear = parseNumericYear(pair[0]);
      deathSortYear = parseNumericYear(pair[1]);
    } else {
      birthSortYear = parseNumericYear(sub);
    }
  }
  return { birthSortYear, deathSortYear };
}

export function hasAnyLifeDate(
  mark: Pick<
    UserEntityMark,
    | 'birthEra'
    | 'birthYear'
    | 'birthMonth'
    | 'birthDay'
    | 'deathEra'
    | 'deathYear'
    | 'deathMonth'
    | 'deathDay'
  >
): boolean {
  return Boolean(
    mark.birthEra?.trim() ||
      mark.birthYear?.trim() ||
      mark.birthMonth?.trim() ||
      mark.birthDay?.trim() ||
      mark.deathEra?.trim() ||
      mark.deathYear?.trim() ||
      mark.deathMonth?.trim() ||
      mark.deathDay?.trim()
  );
}

/**
 * Determines whether a user entity card highlights all matching occurrences across the entire book.
 * Legacy marks without an explicit flag default to book-wide matching for 2+ character names
 * to avoid accidentally highlighting single common characters everywhere.
 */
export function isEntityAppliedToBook(
  mark: Pick<UserEntityMark, 'applyToBook' | 'name'>
): boolean {
  if (typeof mark.applyToBook === 'boolean') return mark.applyToBook;
  return mark.name.trim().length >= 2;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const ENTITY_ALIAS_RELATION_TYPE = '别名';

export const ENTITY_ALIAS_RELATION_TYPES = new Set([
  '别名',
  '又名',
  '曾用名',
  '别称',
  '简称',
  '化名',
  '化身',
  '同人',
]);

export function isAliasRelation(rel?: Pick<EntityRelationItem, 'type'> | null): boolean {
  return Boolean(rel && ENTITY_ALIAS_RELATION_TYPES.has((rel.type || '').trim()));
}

function parseCourtesyAliases(raw?: string): string[] {
  const s = (raw || '').trim();
  if (!s) return [];
  const parts = s.split(/[、，,；;|/／\n]+/);
  const out: string[] = [];
  for (const part of parts) {
    let token = part
      .trim()
      .replace(/^(?:别名|又称|亦称|原名|曾用名|外号|绰号|称号|小名|化名|别称|简称)[:：\s]*/, '')
      .trim();
    if (!token) continue;
    // Strip leading 字/号 only when the remainder is at least 2 characters (e.g. 字君实 -> 君实)
    const ziHaoMatch = token.match(/^[字号](.{2,})$/);
    if (ziHaoMatch) {
      token = ziHaoMatch[1].trim();
    }
    if (token) out.push(token);
  }
  return out;
}

/**
 * Returns all unique linked alias names for an entity mark (excluding its primary `name`).
 * Reads both structured alias rows inside `relations` (type = 别名/又名/曾用名/...) and parsed `courtesyName`.
 */
export function getEntityAliasNames(
  mark: Pick<UserEntityMark, 'name' | 'courtesyName' | 'relations'>
): string[] {
  const primary = (mark.name || '').trim();
  const seen = new Set<string>(primary ? [primary] : []);
  const out: string[] = [];

  for (const rel of mark.relations || []) {
    if (!isAliasRelation(rel)) continue;
    const t = (rel.target || '').trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }

  for (const alias of parseCourtesyAliases(mark.courtesyName)) {
    if (seen.has(alias)) continue;
    seen.add(alias);
    out.push(alias);
  }

  return out;
}

export function getEntityAllNames(
  mark: Pick<UserEntityMark, 'name' | 'courtesyName' | 'relations'>
): string[] {
  const primary = (mark.name || '').trim();
  const aliases = getEntityAliasNames(mark);
  return primary ? [primary, ...aliases] : aliases;
}

/**
 * Returns tokens used for book-wide inline auto-highlighting.
 * Aliases shorter than 2 characters are skipped to avoid false-positive highlights on common single chars.
 */
export function getBookEntityAliasTokens(
  mark: Pick<UserEntityMark, 'name' | 'courtesyName' | 'relations'>
): string[] {
  return getEntityAliasNames(mark).filter((alias) => alias.length >= 2);
}

export function entityMatchesName(
  mark: Pick<UserEntityMark, 'name' | 'courtesyName' | 'relations'>,
  targetName: string
): boolean {
  const norm = targetName.trim().toLowerCase();
  if (!norm) return false;
  return getEntityAllNames(mark).some((n) => n.trim().toLowerCase() === norm);
}

export const ENTITY_EQUIVALENCE_RELATION_TYPES = new Set([
  '同一人物',
  '同一人',
  '分身',
  '前世',
  '转世',
  '本尊',
  '化身',
]);

export const SYMMETRIC_RELATION_TYPES = new Set([
  '情人',
  '恋人',
  '爱人',
  '伴侣',
  '配偶',
  '夫妻',
  '好友',
  '挚友',
  '朋友',
  '友人',
  '密友',
  '知己',
  '盟友',
  '同盟',
  '同伴',
  '伙伴',
  '搭档',
  '同僚',
  '同事',
  '同学',
  '同门',
  '同乡',
  '队友',
  '对手',
  '宿敌',
  '政敌',
  '仇敌',
  '敌人',
  '情敌',
  '竞争',
  '竞争对手',
  '亲戚',
  '亲族',
  '家族成员',
  '未婚夫妻',
]);

export const COMBINED_PAIR_RELATION_TYPES = new Set([
  '父子',
  '父女',
  '母子',
  '母女',
  '兄弟',
  '姐妹',
  '兄妹',
  '姐弟',
  '师徒',
  '君臣',
  '主仆',
  '祖孙',
  '叔侄',
  '表亲',
  '翁婿',
  '婆媳',
]);

export function isEquivalenceRelationType(type?: string | null): boolean {
  const t = (type || '').trim();
  return ENTITY_EQUIVALENCE_RELATION_TYPES.has(t);
}

export function isSymmetricRelationType(type?: string | null): boolean {
  const t = (type || '').trim();
  return SYMMETRIC_RELATION_TYPES.has(t);
}

export function isCombinedPairRelationType(type?: string | null): boolean {
  const t = (type || '').trim();
  return COMBINED_PAIR_RELATION_TYPES.has(t);
}

/**
 * Formats a clear Chinese natural-language reading of a relation record from a character card.
 * Convention: on `ownerName`'s card, `{ target, type }` means "`ownerName` 是 `target` 的 `type`".
 */
export function formatRelationSentence(
  ownerName: string,
  targetName: string,
  relType: string
): string {
  const owner = ownerName.trim() || '当前人物';
  const target = targetName.trim() || '对方';
  const type = relType.trim();
  if (!type) return `${owner} 与 ${target} 有关联`;
  if (isEquivalenceRelationType(type)) return `${owner} 与 ${target} 为同一人物`;
  if (isCombinedPairRelationType(type)) return `${owner} 与 ${target} 为「${type}」关系`;
  if (isSymmetricRelationType(type)) return `${owner} 与 ${target} 互为「${type}」`;
  return `${owner} 是 ${target} 的「${type}」`;
}

const INVERSE_RELATION_MAP: Record<string, string> = {
  // 父母 ↔ 子女
  父: '子女',
  父亲: '子女',
  生父: '亲生子女',
  养父: '养子女',
  义父: '义子女',
  继父: '继子女',
  岳父: '女婿',
  公公: '儿媳',
  母: '子女',
  母亲: '子女',
  生母: '亲生子女',
  养母: '养子女',
  义母: '义子女',
  继母: '继子女',
  岳母: '女婿',
  婆婆: '儿媳',
  父母: '子女',
  双亲: '子女',
  // 子女 ↔ 父母
  子: '父母',
  儿子: '父母',
  长子: '父母',
  次子: '父母',
  嫡子: '父母',
  庶子: '父母',
  养子: '养父母',
  义子: '义父母',
  继子: '继父母',
  女: '父母',
  女儿: '父母',
  长女: '父母',
  次女: '父母',
  嫡女: '父母',
  庶女: '父母',
  养女: '养父母',
  义女: '义父母',
  继女: '继父母',
  子女: '父母',
  女婿: '岳父母',
  儿媳: '公婆',
  // 祖孙
  祖父: '孙辈',
  祖母: '孙辈',
  爷爷: '孙辈',
  奶奶: '孙辈',
  外祖父: '外孙辈',
  外祖母: '外孙辈',
  外公: '外孙辈',
  外婆: '外孙辈',
  孙: '祖父母',
  孙子: '祖父母',
  孙女: '祖父母',
  外孙: '外祖父母',
  外孙女: '外祖父母',
  // 兄姐弟妹（中性推断）
  兄: '弟/妹',
  兄长: '弟/妹',
  哥哥: '弟/妹',
  长兄: '弟/妹',
  姐: '弟/妹',
  姐姐: '弟/妹',
  姊: '弟/妹',
  弟: '兄/姐',
  弟弟: '兄/姐',
  幼弟: '兄/姐',
  妹: '兄/姐',
  妹妹: '兄/姐',
  幼妹: '兄/姐',
  表兄: '表弟/妹',
  表姐: '表弟/妹',
  表弟: '表兄/姐',
  表妹: '表兄/姐',
  堂兄: '堂弟/妹',
  堂姐: '堂弟/妹',
  堂弟: '堂兄/姐',
  堂妹: '堂兄/姐',
  // 叔伯姑舅姨 ↔ 侄 / 外甥
  伯: '侄/侄女',
  伯父: '侄/侄女',
  叔: '侄/侄女',
  叔父: '侄/侄女',
  姑: '侄/侄女',
  姑母: '侄/侄女',
  舅: '外甥',
  舅父: '外甥',
  姨: '外甥',
  姨母: '外甥',
  侄: '叔伯/姑',
  侄子: '叔伯/姑',
  侄女: '叔伯/姑',
  外甥: '舅/姨',
  外甥女: '舅/姨',
  // 夫妻
  夫: '妻',
  丈夫: '妻',
  妻: '夫',
  妻子: '夫',
  正妻: '夫',
  妾: '夫',
  未婚夫: '未婚妻',
  未婚妻: '未婚夫',
  // 师徒
  师: '徒/弟子',
  师父: '徒/弟子',
  师傅: '徒/弟子',
  老师: '学生',
  先生: '学生',
  导师: '学生',
  恩师: '弟子',
  教官: '学员',
  徒: '师',
  徒弟: '师',
  弟子: '师',
  门生: '恩师',
  学生: '老师',
  // 君臣 / 职场 / 主仆
  君: '臣',
  君主: '臣',
  国君: '臣',
  王: '臣',
  皇帝: '臣',
  主公: '臣属',
  臣: '君',
  臣属: '主公',
  上司: '下属',
  上级: '下属',
  长官: '部下',
  领导: '下属',
  首领: '成员',
  掌门: '弟子',
  雇主: '雇员',
  主: '仆/侍',
  主人: '仆/侍',
  少主: '护卫/仆',
  家主: '家臣',
  下属: '上司',
  部下: '长官',
  随从: '主人',
  护卫: '主公/主人',
  家臣: '家主',
  管家: '主人',
  仆: '主人',
  仆人: '主人',
  男仆: '主人',
  女仆: '主人',
  侍从: '主人',
  侍卫: '主公/主人',
  丫鬟: '主人',
  幕僚: '主公',
  // 恩怨 / 其他有向关系
  恩人: '受恩者',
  救命恩人: '受恩者',
  养育者: '被养育者',
  监护人: '被监护者',
  保护者: '被保护者',
  继承人: '被继承者',
  追杀者: '被追杀者',
  刺客: '目标',
  暗恋: '被暗恋',
  单恋: '被单恋',
  效忠: '被效忠者',
  背叛: '被背叛者',
};

/**
 * Infers the neutral opposite role label for a directional Chinese relation type
 * so asymmetric bidirectional edges display both ends clearly even when recorded on one card.
 */
export function inferInverseRelationType(relType?: string | null): string | undefined {
  const t = (relType || '').trim();
  if (!t) return undefined;
  if (isEquivalenceRelationType(t) || isSymmetricRelationType(t) || isCombinedPairRelationType(t)) {
    return undefined;
  }
  return INVERSE_RELATION_MAP[t];
}


