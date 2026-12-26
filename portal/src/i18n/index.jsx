import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import en from './en.json';
import fil from './fil.json';
import { PortalError } from '../lib/models.js';

const dictionaries = { en, fil };

/**
 * Fills {placeholders}. Handles the one plural text (daysAgo):
 * "{count, plural, =1{1 day ago} other{{count} days ago}}".
 */
export function format(template, params = {}) {
  if (template == null) return '';
  const plural = template.match(/^\{(\w+), plural, =1\{(.*)\} other\{(.*)\}\}$/);
  if (plural) {
    const [, key, one, other] = plural;
    return format(Number(params[key]) === 1 ? one : other, params);
  }
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

const LanguageContext = createContext(null);

/** English / Filipino for the whole portal (default English). */
export function LanguageProvider({ children, initial = 'en' }) {
  const [lang, setLang] = useState(initial);
  useEffect(() => {
    document.documentElement.lang = lang === 'fil' ? 'fil' : 'en';
  }, [lang]);
  const t = useCallback(
    (key, params) => format(dictionaries[lang][key] ?? dictionaries.en[key] ?? key, params),
    [lang],
  );
  const value = useMemo(() => ({ lang, setLang, t }), [lang, t]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function useT() {
  return useContext(LanguageContext).t;
}

/** The plain-language text for a portal error. */
export function errorText(t, problem) {
  // Sign-in errors can carry the tries left or the end of the lock.
  const { error, left, until } = typeof problem === 'object' && problem ? problem : { error: problem };
  switch (error) {
    case PortalError.locked:
      return t('errorLocked', {
        time: new Date(until).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }),
      });
    case PortalError.wrongCode:
      return t('errorWrongCode');
    case PortalError.idle:
      return t('errorIdle');
    case PortalError.noInternet:
      return t('errorNoInternet');
    case PortalError.wrongLogin:
      return left ? `${t('errorWrongLogin')} ${t('triesLeft', { count: left })}` : t('errorWrongLogin');
    case PortalError.notSuperAdmin:
      return t('errorNotSuperAdmin');
    case PortalError.alreadyRegistered:
      return t('errorAlreadyRegistered');
    case PortalError.duplicate:
      return t('errorDuplicate');
    case PortalError.unpaidOutput:
      return t('cannotDeleteBody');
    case PortalError.lastAdmin:
      return t('lastAdminBody');
    case PortalError.serverFunction:
      return t('errorServerFunction');
    case PortalError.resetLinkInvalid:
      return t('errorResetLinkInvalid');
    case PortalError.nameTaken:
      return t('errorNameTaken');
    case PortalError.requestWaiting:
      return t('roleLocked');
    case PortalError.catalogNameTaken:
      return t('errorCatalogNameTaken');
    case PortalError.catalogNameInvalid:
      return t('errorCatalogNameInvalid');
    case PortalError.priceInvalid:
      return t('errorPriceInvalid');
    case PortalError.priceDatePast:
      return t('errorPriceDatePast');
    case PortalError.priceLocked:
      return t('errorPriceLocked');
    case PortalError.switchOffFirst:
      return t('errorSwitchOffFirst');
    case PortalError.unpaidNeedsPrice:
      return t('errorUnpaidNeedsPrice');
    case PortalError.someoneRecording:
      return t('errorSomeoneRecording');
    case PortalError.imageUnreadable:
      return t('errorImageUnreadable');
    case PortalError.rangeInvalid:
      return t('errorRangeInvalid');
    default:
      return t('errorGeneric');
  }
}
