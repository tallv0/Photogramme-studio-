import { useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { TranslationKey } from '../lib/i18n';
import { Button } from './ui/Button';

interface PWAInstallButtonProps {
  t: (key: TranslationKey) => string;
  variant?: 'header' | 'settings';
}

export function PWAInstallButton({ t, variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const iosModal = showIOSGuide ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('pwaIosGuideTitle')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={() => setShowIOSGuide(false)}
    >
      <div
        className="w-full max-w-sm rounded-3xl border border-border bg-card p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <Share className="h-4 w-4" />
            </span>
            <h3 className="text-base font-semibold tracking-tight text-foreground">
              {t('pwaIosGuideTitle')}
            </h3>
          </div>
          <button
            type="button"
            aria-label={t('close')}
            onClick={() => setShowIOSGuide(false)}
            className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
          <li>1. {t('pwaIosStep1')}</li>
          <li>2. {t('pwaIosStep2')}</li>
        </ol>

        <Button
          variant="primary"
          size="md"
          className="mt-5 w-full rounded-full"
          onClick={() => setShowIOSGuide(false)}
        >
          {t('close')}
        </Button>
      </div>
    </div>
  ) : null;

  if (variant === 'settings') {
    if (isInstalled) {
      return (
        <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{t('pwaInstalledBadge')}</span>
        </div>
      );
    }

    if (isInstallable) {
      return (
        <Button
          variant="primary"
          size="sm"
          className="rounded-full"
          onClick={() => void install()}
        >
          <Download className="h-4 w-4" />
          <span>{t('pwaInstallApp')}</span>
        </Button>
      );
    }

    if (isIOS) {
      return (
        <>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={() => setShowIOSGuide(true)}
          >
            <Smartphone className="h-4 w-4" />
            <span>{t('pwaInstallIos')}</span>
          </Button>
          {iosModal}
        </>
      );
    }

    return (
      <p className="text-xs leading-relaxed text-muted-foreground">{t('pwaBrowserHint')}</p>
    );
  }

  // Header compact variant: suppress completely when already running standalone
  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="h-8 gap-1.5 rounded-full px-2.5 text-xs lg:h-9 lg:px-3"
        onClick={() => void install()}
        title={t('pwaInstallApp')}
      >
        <Download className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">{t('pwaInstallShort')}</span>
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 rounded-full px-2.5 text-xs lg:h-9 lg:px-3"
          onClick={() => setShowIOSGuide(true)}
          title={t('pwaInstallIos')}
        >
          <Smartphone className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t('pwaInstallShort')}</span>
        </Button>
        {iosModal}
      </>
    );
  }

  return null;
}
