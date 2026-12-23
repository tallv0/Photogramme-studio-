import { useEffect, useState } from 'react';
import {
  Accessibility,
  BookOpen,
  Check,
  ChevronDown,
  Cpu,
  Download,
  FileImage,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Palette,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AccentColor,
  AppSettings,
  ExportFormat,
  ExtractionMode,
  FormatCapabilities,
  Locale,
  ThemeMode,
} from '../types/photogramme';
import type { TranslationKey } from '../lib/i18n';
import { formatBytes, LOCALE_LABELS } from '../lib/i18n';
import { FORMAT_META } from '../lib/exporter';
import { getOpfsCacheStats, type OpfsCacheStats } from '../lib/opfsCache';
import { Button } from './ui/Button';
import { PWAInstallButton } from './PWAInstallButton';

interface SettingsViewProps {
  t: (key: TranslationKey) => string;
  activeSubTab: string;
  onSelectSubTab: (sub: string) => void;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  capabilities: FormatCapabilities;
  onClearFastCache: () => Promise<void>;
  onPurgeAll: () => Promise<void>;
}

const SETTINGS_TABS: Array<{ key: string; labelKey: TranslationKey }> = [
  { key: 'general', labelKey: 'subGeneral' },
  { key: 'defaultExport', labelKey: 'subDefaultExport' },
  { key: 'extraction', labelKey: 'subExtractionSettings' },
  { key: 'performance', labelKey: 'subPerformance' },
  { key: 'privacy', labelKey: 'subPrivacy' },
  { key: 'application', labelKey: 'subApplication' },
  { key: 'about', labelKey: 'subAbout' },
];

const LOCALE_CODES: Record<Locale, string> = {
  fr: 'FR',
  en: 'EN',
  de: 'DE',
  es: 'ES',
  zh: 'ZH',
  ru: 'RU',
};

const ACCENTS: Array<{ key: AccentColor; swatch: string; labelKey: TranslationKey }> = [
  { key: 'amber', swatch: 'bg-[#b45309] dark:bg-[#f59e0b]', labelKey: 'accentAmber' },
  { key: 'emerald', swatch: 'bg-[#047857] dark:bg-[#10b981]', labelKey: 'accentEmerald' },
  { key: 'ocean', swatch: 'bg-[#1d4ed8] dark:bg-[#60a5fa]', labelKey: 'accentOcean' },
  { key: 'crimson', swatch: 'bg-[#be123c] dark:bg-[#fb7185]', labelKey: 'accentCrimson' },
  { key: 'indigo', swatch: 'bg-[#4338ca] dark:bg-[#818cf8]', labelKey: 'accentIndigo' },
  { key: 'cyan', swatch: 'bg-[#0e7490] dark:bg-[#22d3ee]', labelKey: 'accentCyan' },
];

const EXPORT_FORMATS: ExportFormat[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
];

interface HelpSection {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof Upload;
  items: Array<{ label: string; detail: string }>;
}

const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'import',
    title: 'Import',
    subtitle: 'Charger et sonder vos vidéos locales sans envoi réseau',
    icon: Upload,
    items: [
      {
        label: 'Sélectionner des fichiers',
        detail:
          'Choisissez une ou plusieurs vidéos depuis votre appareil (MP4, WebM, MOV, MKV…). Tout est décodé localement dans votre navigateur.',
      },
      {
        label: 'Sondage réel & file locale',
        detail:
          'Photogramme mesure automatiquement la résolution, la durée, la cadence FPS réelle (CFR/VFR) et le codec avant d’ouvrir le fichier dans le Studio.',
      },
    ],
  },
  {
    id: 'studio',
    title: 'Studio',
    subtitle: 'Lire, découper vos plages et extraire les meilleures images',
    icon: Film,
    items: [
      {
        label: 'Lecteur vidéo & pellicule mono-ligne',
        detail:
          'Cliquez sur la vidéo pour lire ou mettre en pause. Glissez sur la barre ou cliquez sur n’importe quelle vignette de la pellicule pour vous déplacer instantanément.',
      },
      {
        label: 'Commandes de lecture & Options',
        detail:
          'Avancez ou reculez de ±1 image, ±10 images ou ±2 s. Le bouton Options (à gauche de Capturer) active ou coupe le son et affiche le nom et la résolution exacte de la vidéo ; le sélecteur de droite ajuste la vitesse (0.1× à 2×).',
      },
      {
        label: 'Plages (Début / Fin & Molette)',
        detail:
          'Faites glisser la molette centrale image par image, puis appuyez sur « Début » et « Fin » pour encadrer la zone sur la pellicule. Dépliez le tiroir en bas du lecteur pour gérer plusieurs plages ou activer l’Aimant.',
      },
      {
        label: 'Bloc Extraction (6 modes)',
        detail:
          'Choisissez entre Manuel (image affichée), Intervalle (toutes les X secondes/images), Nombre fixe, Scènes (changements de plan), Meilleures (image la plus nette par segment) ou Images clés.',
      },
      {
        label: 'Analyse & Marqueurs',
        detail:
          'Consultez le score de netteté en direct, la courbe cliquable et l’histogramme RVB. Ajoutez des marqueurs nommés pour revenir d’un clic aux instants clés.',
      },
    ],
  },
  {
    id: 'gallery',
    title: 'Galerie',
    subtitle: 'Trier, affiner la netteté et organiser vos captures',
    icon: ImageIcon,
    items: [
      {
        label: 'Filtres rapides & recherche',
        detail:
          'Faites défiler les onglets en haut (Toutes, Favoris, Doublons, Collections, Tags, Corbeille), recherchez par timecode ou score, et triez par chronologie, netteté ou similarité.',
      },
      {
        label: 'Comparer plusieurs images',
        detail:
          'Cochez au moins 2 images pour activer le bouton « Comparer » et examiner jusqu’à 4 captures côte à côte avec zoom synchronisé.',
      },
      {
        label: 'Affiner ±15 & actions rapides',
        detail:
          'Chaque image peut être mise en favori, copiée, exportée en un clic, supprimée ou optimisée avec « Affiner ±15 », qui recherche automatiquement une image plus nette autour du même instant.',
      },
    ],
  },
  {
    id: 'export',
    title: 'Export',
    subtitle: 'Retoucher en direct et télécharger en lot ou en planche contact',
    icon: Download,
    items: [
      {
        label: 'Aperçu en direct (Dimensions & Retouches)',
        detail:
          'Ouvrez Dimensions sous l’aperçu pour recadrer (16:9, 1:1, 9:16, 4:3…) ou redimensionner, et Retouches pour pivoter, retourner ou régler luminosité, contraste, netteté et désentrelacement en temps réel.',
      },
      {
        label: 'Format, Nommage & Métadonnées',
        detail:
          'Sélectionnez JPEG, PNG, WebP ou AVIF et la qualité, personnalisez le modèle de nom de fichier et joignez un fichier JSON ou CSV si nécessaire.',
      },
      {
        label: 'Planche contact & Export par lot',
        detail:
          'Configurez la grille de planche contact (PNG ou PDF multipage), choisissez la portée (Toutes, Sélection ou Favoris) puis lancez le téléchargement individuel ou en archive ZIP.',
      },
    ],
  },
  {
    id: 'library',
    title: 'Bibliothèque',
    subtitle: 'Retrouver vos projets récents et sauvegarder votre travail',
    icon: FolderOpen,
    items: [
      {
        label: 'Projets & Historique d’exports',
        detail:
          'Rouvrez un projet existant pour retrouver ses captures, plages et marqueurs. Si la vidéo provenait d’un fichier local, reconnectez simplement le fichier d’origine.',
      },
      {
        label: 'Sauvegardes JSON / ZIP & Mode Zéro historique',
        detail:
          'Exportez vos réglages et projets en JSON léger ou en archive ZIP complète (incluant toutes les captures), restaurez l’un ou l’autre en un clic, ou activez le mode Zéro historique.',
      },
    ],
  },
  {
    id: 'settings',
    title: 'Réglages',
    subtitle: 'Adapter l’interface, les seuils d’analyse et la confidentialité',
    icon: Settings2,
    items: [
      {
        label: 'Général & Apparence',
        detail:
          'Changez instantanément la langue, le thème (Système, Clair ivoire, Sombre graphite…), l’une des 6 couleurs d’accent et les options d’accessibilité.',
      },
      {
        label: 'Export par défaut, Extraction & Performance',
        detail:
          'Définissez votre format et mode d’extraction préférés, ajustez le seuil de détection des doublons et la précision d’analyse selon la puissance de votre appareil.',
      },
      {
        label: 'Confidentialité & Purge',
        detail:
          'Contrôlez le stockage local IndexedDB et effacez toutes les données enregistrées à tout moment en un clic confirmé.',
      },
    ],
  },
];

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 py-3 text-left transition-colors hover:text-foreground cursor-pointer"
    >
      <span className="text-xs font-medium text-foreground sm:text-sm">{label}</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-primary' : 'bg-muted-foreground/30'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-1'
          }`}
        />
      </span>
    </button>
  );
}

export function SettingsView({
  t,
  activeSubTab,
  onSelectSubTab,
  settings,
  onUpdateSettings,
  capabilities,
  onClearFastCache,
  onPurgeAll,
}: SettingsViewProps) {
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [openHelpId, setOpenHelpId] = useState<string>('studio');
  const [opfsStats, setOpfsStats] = useState<OpfsCacheStats | null>(null);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    if (activeSubTab !== 'performance' && activeSubTab !== 'privacy') return;
    let cancelled = false;
    void getOpfsCacheStats().then((stats) => {
      if (!cancelled) setOpfsStats(stats);
    });
    return () => {
      cancelled = true;
    };
  }, [activeSubTab]);

  const isFormatSupported = (fmt: ExportFormat) => {
    if (fmt === 'image/jpeg') return capabilities.jpeg;
    if (fmt === 'image/png') return capabilities.png;
    if (fmt === 'image/webp') return capabilities.webp;
    return capabilities.avif;
  };

  return (
    <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-6 px-3 pb-24 pt-3 md:grid-cols-[220px_minmax(0,1fr)] sm:px-6 lg:pb-12">
      {/* Desktop Vertical Settings Rail */}
      <nav className="hidden space-y-1 md:block" aria-label={t('navSettings')}>
        {SETTINGS_TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => onSelectSubTab(item.key)}
            className={`flex w-full items-center rounded-xl px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
              activeSubTab === item.key
                ? 'border border-border bg-card font-semibold text-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            }`}
          >
            {t(item.labelKey)}
          </button>
        ))}
      </nav>

      <div className="min-w-0 space-y-5">
        {activeSubTab === 'general' && (
          <>
            {/* 1. Redesigned Language Card */}
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Globe className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('languageTitle')}
                </h2>
              </div>

              <div className="p-4 sm:p-5">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(Object.keys(LOCALE_LABELS) as Locale[]).map((loc) => {
                    const active = settings.locale === loc;
                    return (
                      <button
                        key={loc}
                        type="button"
                        onClick={() => onUpdateSettings({ locale: loc })}
                        className={`flex h-14 flex-col items-center justify-center gap-0.5 rounded-xl border px-2 transition-all cursor-pointer ${
                          active
                            ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                            : 'border-border/80 bg-muted/20 text-foreground hover:border-foreground/20 hover:bg-muted/45'
                        }`}
                      >
                        <span className="font-mono text-[10px] font-semibold tracking-wider opacity-75">
                          {LOCALE_CODES[loc]}
                        </span>
                        <span className="truncate text-xs font-medium">{LOCALE_LABELS[loc]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* 2. Redesigned Appearance & 7 Accent Colors Card */}
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Palette className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('themeTitle')}
                </h2>
              </div>

              <div className="space-y-5 p-4 sm:p-5">
                {/* 6 Visual Theme Tiles (System, Ivory Light, Graphite Dark, Sky Light, Mint Light, Violet Dark) */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {(
                    [
                      {
                        val: 'system' as ThemeMode,
                        labelKey: 'themeSystem' as TranslationKey,
                        swatchBg: 'bg-gradient-to-r from-[#f7f6f3] from-50% to-[#16171c] to-50%',
                        swatchCard: 'bg-white border-[#a5aab8]',
                      },
                      {
                        val: 'light' as ThemeMode,
                        labelKey: 'themeLight' as TranslationKey,
                        swatchBg: 'bg-[#f7f6f3]',
                        swatchCard: 'bg-white border-[#dbd9d3]',
                      },
                      {
                        val: 'dark' as ThemeMode,
                        labelKey: 'themeDark' as TranslationKey,
                        swatchBg: 'bg-[#16171c]',
                        swatchCard: 'bg-[#22242b] border-[#353842]',
                      },
                      {
                        val: 'sky-light' as ThemeMode,
                        labelKey: 'themeSkyLight' as TranslationKey,
                        swatchBg: 'bg-[#edf4fc]',
                        swatchCard: 'bg-white border-[#c4d7ec]',
                      },
                      {
                        val: 'mint-light' as ThemeMode,
                        labelKey: 'themeMintLight' as TranslationKey,
                        swatchBg: 'bg-[#ecf7f0]',
                        swatchCard: 'bg-white border-[#bcdac7]',
                      },
                      {
                        val: 'violet-dark' as ThemeMode,
                        labelKey: 'themeVioletDark' as TranslationKey,
                        swatchBg: 'bg-[#181326]',
                        swatchCard: 'bg-[#251e39] border-[#3d325a]',
                      },
                    ] as const
                  ).map(({ val, labelKey, swatchBg, swatchCard }) => {
                    const active = settings.theme === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => onUpdateSettings({ theme: val })}
                        className={`flex items-center justify-between gap-2.5 rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                          active
                            ? 'border-primary bg-primary/[0.08] text-foreground ring-1 ring-primary/25'
                            : 'border-border/80 bg-muted/20 text-muted-foreground hover:border-foreground/20 hover:bg-muted/45 hover:text-foreground'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className={`relative grid h-8 w-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-border/70 p-1 ${swatchBg}`}
                          >
                            <span className={`h-3.5 w-6 rounded-[3px] border ${swatchCard}`} />
                          </span>
                          <span className="truncate text-xs font-medium">{t(labelKey)}</span>
                        </div>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>

                {/* 6 Calibrated Studio Accents */}
                <div className="space-y-3 border-t border-border/80 pt-4">
                  <p className="text-xs font-medium text-muted-foreground">{t('accentLabel')}</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {ACCENTS.map((ac) => {
                      const active = settings.accent === ac.key;
                      return (
                        <button
                          key={ac.key}
                          type="button"
                          onClick={() => onUpdateSettings({ accent: ac.key })}
                          className={`flex h-11 sm:h-10 items-center justify-between gap-2 rounded-xl border px-3 transition-all cursor-pointer ${
                            active
                              ? 'border-primary bg-primary/[0.08] text-foreground ring-1 ring-primary/25'
                              : 'border-border/80 bg-muted/20 text-muted-foreground hover:border-foreground/20 hover:bg-muted/45 hover:text-foreground'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`h-4 w-4 shrink-0 rounded-full ring-2 ring-background shadow-xs ${ac.swatch}`}
                            />
                            <span className="truncate text-xs font-medium">{t(ac.labelKey)}</span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* 3. Redesigned Accessibility Card with Smooth iOS Switches */}
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Accessibility className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('accessibilityTitle')}
                </h2>
              </div>

              <div className="divide-y divide-border/80 px-4 py-1 sm:px-5">
                <ToggleRow
                  label={t('highContrast')}
                  checked={settings.highContrast}
                  onChange={(next) => onUpdateSettings({ highContrast: next })}
                />
                <ToggleRow
                  label={t('reducedMotion')}
                  checked={settings.reduceMotion}
                  onChange={(next) => onUpdateSettings({ reduceMotion: next })}
                />
                <ToggleRow
                  label={t('autoSave')}
                  checked={settings.autoSave}
                  onChange={(next) => onUpdateSettings({ autoSave: next })}
                />
              </div>
            </section>
          </>
        )}

        {/* 4. Redesigned Default Export Card */}
        {activeSubTab === 'defaultExport' && (
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <FileImage className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('subDefaultExport')}
              </h2>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {EXPORT_FORMATS.map((fmt) => {
                  const supported = isFormatSupported(fmt);
                  const meta = FORMAT_META[fmt];
                  const active = settings.defaultExportFormat === fmt;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      disabled={!supported}
                      onClick={() => onUpdateSettings({ defaultExportFormat: fmt })}
                      className={`flex min-h-[64px] flex-col items-center justify-center rounded-xl border px-3 py-2.5 text-center transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 ${
                        active
                          ? 'border-primary bg-primary/[0.08] ring-1 ring-primary/25'
                          : 'border-border/80 bg-muted/20 hover:border-foreground/20 hover:bg-muted/45'
                      }`}
                    >
                      <span
                        className={`text-sm font-semibold tracking-tight ${
                          active ? 'text-primary' : 'text-foreground'
                        }`}
                      >
                        {meta.label}
                      </span>
                      <span className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                        {!supported
                          ? t('formatUnsupported')
                          : !meta.supportsQuality
                            ? t('formatLossless')
                            : `.${meta.ext}`}
                      </span>
                    </button>
                  );
                })}
              </div>

              {FORMAT_META[settings.defaultExportFormat].supportsQuality && (
                <div className="space-y-2.5 rounded-xl border border-border/60 bg-muted/25 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <label
                      htmlFor="default-export-quality"
                      className="font-medium text-muted-foreground"
                    >
                      {t('qualityLabel')}
                    </label>
                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      {settings.defaultExportQuality} %
                    </span>
                  </div>
                  <input
                    id="default-export-quality"
                    type="range"
                    min={20}
                    max={100}
                    value={settings.defaultExportQuality}
                    onChange={(e) =>
                      onUpdateSettings({ defaultExportQuality: Number(e.target.value) })
                    }
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>
              )}
            </div>
          </section>
        )}

        {activeSubTab === 'extraction' && (
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
            <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
              <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                {t('extractionRulesTitle')}
              </h2>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(
                  [
                    ['manual', 'modeManual'],
                    ['interval', 'modeInterval'],
                    ['fixedCount', 'modeFixedCount'],
                    ['scenes', 'modeScenes'],
                    ['best', 'modeBest'],
                    ['keyframes', 'modeKeyframes'],
                  ] as Array<[ExtractionMode, TranslationKey]>
                ).map(([m, labelKey]) => {
                  const active = settings.defaultExtractionMode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onUpdateSettings({ defaultExtractionMode: m })}
                      className={`h-10 rounded-xl border px-3 text-xs font-medium transition-all cursor-pointer ${
                        active
                          ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                          : 'border-border/80 bg-muted/20 text-muted-foreground hover:bg-muted/45 hover:text-foreground'
                      }`}
                    >
                      {t(labelKey)}
                    </button>
                  );
                })}
              </div>

              <div className="divide-y divide-border/80 border-t border-border/80">
                <ToggleRow
                  label={t('enableDedup')}
                  checked={settings.enableDedup}
                  onChange={(next) => onUpdateSettings({ enableDedup: next })}
                />

                <div className="space-y-2 py-3.5">
                  <div className="flex justify-between text-xs sm:text-sm">
                    <span className="font-medium text-foreground">{t('dHashThresholdLabel')}</span>
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      {settings.dHashThreshold} / 64
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={18}
                    value={settings.dHashThreshold}
                    onChange={(e) =>
                      onUpdateSettings({ dHashThreshold: Number(e.target.value) })
                    }
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                <div className="space-y-2 py-3.5">
                  <div className="flex justify-between text-xs sm:text-sm">
                    <span className="font-medium text-foreground">{t('minSharpnessLabel')}</span>
                    <span className="font-mono font-semibold tabular-nums text-foreground">
                      {settings.minSharpness} / 100
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={85}
                    value={settings.minSharpness}
                    onChange={(e) =>
                      onUpdateSettings({ minSharpness: Number(e.target.value) })
                    }
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                <ToggleRow
                  label={t('rejectBlackWhiteFlat')}
                  checked={settings.rejectBlackWhiteFlat}
                  onChange={(next) => onUpdateSettings({ rejectBlackWhiteFlat: next })}
                />
              </div>
            </div>
          </section>
        )}

        {activeSubTab === 'performance' && (
          <div className="space-y-4">
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Cpu className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('performanceTitle')}
                </h2>
              </div>

              <div className="space-y-4 p-4 sm:p-5">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('analysisWidthLabel')}
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {([320, 480, 640] as const).map((w) => {
                      const active = settings.analysisWidth === w;
                      return (
                        <button
                          key={w}
                          type="button"
                          onClick={() => onUpdateSettings({ analysisWidth: w })}
                          className={`h-10 rounded-xl border font-mono text-xs font-semibold tabular-nums transition-all cursor-pointer ${
                            active
                              ? 'border-primary bg-primary/[0.08] text-primary ring-1 ring-primary/25'
                              : 'border-border/80 bg-muted/20 text-foreground hover:bg-muted/45'
                          }`}
                        >
                          {w} px
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-t border-border/80">
                  <ToggleRow
                    label={t('ecoModeLabel')}
                    checked={settings.ecoMode}
                    onChange={(next) => onUpdateSettings({ ecoMode: next })}
                  />
                </div>

                <div className="border-t border-border/80 pt-4">
                  <h3 className="text-xs font-semibold text-muted-foreground">
                    {t('capabilitiesTitle')}
                  </h3>
                  <dl className="mt-2 divide-y divide-border/80 text-xs sm:text-sm">
                    {(
                      [
                        ['JPEG', capabilities.jpeg],
                        ['PNG', capabilities.png],
                        ['WebP', capabilities.webp],
                        ['AVIF', capabilities.avif],
                        ['IndexedDB', typeof indexedDB !== 'undefined'],
                        ['Web Worker', typeof Worker !== 'undefined'],
                        [
                          'Frame Callback (rVFC)',
                          typeof HTMLVideoElement !== 'undefined' &&
                            'requestVideoFrameCallback' in HTMLVideoElement.prototype,
                        ],
                      ] as const
                    ).map(([label, ok]) => (
                      <div key={label} className="flex justify-between py-2.5">
                        <dt className="font-medium text-foreground">{label}</dt>
                        <dd
                          className={`font-mono text-xs ${
                            ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'
                          }`}
                        >
                          {ok ? t('statusReady') : t('formatUnsupported')}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <HardDrive className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('fastCacheTitle')}
                </h2>
              </div>

              <div className="space-y-4 p-4 sm:p-5">
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {t('fastCacheDesc')}
                </p>

                {opfsStats && !opfsStats.available ? (
                  <p className="rounded-xl border border-border/70 bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground">
                    {t('fastCacheUnavailable')}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="rounded-xl border border-border/70 bg-muted/20 px-3.5 py-3">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {t('fastCacheFilmstripsLabel')}
                      </p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
                        {opfsStats
                          ? formatBytes(opfsStats.filmstripBytes, settings.locale)
                          : '—'}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {opfsStats ? `${opfsStats.filmstripCount} ${t('fastCacheCountUnit')}` : '…'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-border/70 bg-muted/20 px-3.5 py-3">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        {t('fastCacheCapturesLabel')}
                      </p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
                        {opfsStats
                          ? formatBytes(opfsStats.captureBytes, settings.locale)
                          : '—'}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                        {opfsStats ? `${opfsStats.captureCount} ${t('fastCacheCountUnit')}` : '…'}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      clearingCache ||
                      !opfsStats?.available ||
                      (opfsStats?.filmstripBytes === 0 && opfsStats?.filmstripCount === 0)
                    }
                    onClick={async () => {
                      setClearingCache(true);
                      try {
                        await onClearFastCache();
                        const refreshed = await getOpfsCacheStats();
                        setOpfsStats(refreshed);
                      } finally {
                        setClearingCache(false);
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{t('fastCacheClearBtn')}</span>
                  </Button>
                </div>
              </div>
            </section>
          </div>
        )}

        {activeSubTab === 'privacy' && (
          <>
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('privacyTitle')}
                </h2>
              </div>
              <div className="space-y-2.5 p-4 sm:p-5">
                <p className="text-sm font-semibold text-foreground">{t('privacyHeadline')}</p>
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {t('privacyDetail')}
                </p>
                <p className="border-t border-border/80 pt-3 font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                  {t('privacyBadgeCheck')}
                </p>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="px-4 py-1 sm:px-5">
                <ToggleRow
                  label={t('zeroHistoryLabel')}
                  checked={settings.zeroHistory}
                  onChange={(next) => onUpdateSettings({ zeroHistory: next })}
                />
              </div>

              <div className="border-t border-border/80 bg-muted/15 p-4 sm:p-5">
                <h3 className="text-sm font-semibold text-foreground">{t('purgeAllTitle')}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t('purgeAllDesc')}</p>
                <Button
                  variant="destructive"
                  size="sm"
                  className="mt-3"
                  onClick={() => setConfirmPurge(true)}
                >
                  <Trash2 className="h-4 w-4" />
                  {t('purgeButton')}
                </Button>
              </div>
            </section>
          </>
        )}

        {/* 5. PWA Install Card + Structured Accordion User Help Guide */}
        {activeSubTab === 'application' && (
          <div className="space-y-4">
            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3 sm:px-5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                  <Smartphone className="h-3.5 w-3.5" />
                </span>
                <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                  {t('pwaSectionTitle')}
                </h2>
              </div>
              <div className="space-y-3 p-4 sm:p-5">
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  {t('pwaSectionDesc')}
                </p>
                <PWAInstallButton t={t} variant="settings" />
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
              <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-3 sm:px-5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                    <BookOpen className="h-3.5 w-3.5" />
                  </span>
                  <h2 className="truncate whitespace-nowrap text-sm font-semibold tracking-tight">
                    {t('shortcutsTitle')}
                  </h2>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                  {HELP_SECTIONS.length} sections
                </span>
              </div>

            <div className="divide-y divide-border/80">
              {HELP_SECTIONS.map((sec) => {
                const Icon = sec.icon;
                const isOpen = openHelpId === sec.id;
                return (
                  <div key={sec.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenHelpId((cur) => (cur === sec.id ? '' : sec.id))}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors cursor-pointer sm:px-5 ${
                        isOpen ? 'bg-primary/[0.04]' : 'hover:bg-muted/35'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl border transition-colors ${
                            isOpen
                              ? 'border-primary/30 bg-primary/10 text-primary'
                              : 'border-border/80 bg-muted/40 text-muted-foreground'
                          }`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-foreground">
                            {sec.title}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">{sec.subtitle}</p>
                        </div>
                      </div>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 ${
                          isOpen ? 'rotate-180 text-primary' : ''
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div className="divide-y divide-border/60 border-t border-border/60 bg-muted/15 px-4 sm:px-5">
                        {sec.items.map((item) => (
                          <div key={item.label} className="py-3 pl-11">
                            <p className="text-xs font-semibold text-foreground sm:text-sm">
                              {item.label}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                              {item.detail}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          </div>
        )}

        {activeSubTab === 'about' && (
          <section className="rounded-2xl border border-border bg-card p-8 text-center shadow-xs">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-border bg-muted/60 text-primary">
              <Film className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-xl font-semibold tracking-tight">Photogramme</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
              {t('aboutDesc')}
            </p>
            <p className="mt-4 font-mono text-xs text-muted-foreground">{t('versionLabel')}</p>
          </section>
        )}
      </div>

      {/* Confirmed Full Purge AlertDialog */}
      {confirmPurge && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setConfirmPurge(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl border bg-popover p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold">{t('purgeConfirmTitle')}</h3>
            <p className="mt-2 text-sm text-muted-foreground">{t('purgeConfirmDesc')}</p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmPurge(false)}>
                {t('cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={async () => {
                  await onPurgeAll();
                  setConfirmPurge(false);
                }}
              >
                {t('confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
