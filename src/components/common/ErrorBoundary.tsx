import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, Save, RefreshCw } from 'lucide-react';
import { exportProjectFile } from '../../store/exportActions';
import { t } from '../../i18n';

interface Props {
  children: ReactNode;
  /** Bereich, z. B. „Arbeitsfläche“ – nur für die Konsole */
  area: string;
  /** kompakte Darstellung (z. B. für Dialoge) */
  compact?: boolean;
  onReset?: () => void;
}

/**
 * Fängt Fehler beim Darstellen ab. Ohne ihn würde ein einziger Fehler die ganze Oberfläche
 * leeren. Das Projekt selbst liegt im Speicher und wird weiter automatisch gesichert; von
 * hier lässt es sich zusätzlich als Datei sichern.
 */
export class ErrorBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`Darstellungsfehler (${this.props.area})`, error, info.componentStack);
  }

  private reset = () => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={`error-boundary ${this.props.compact ? 'compact' : ''}`} role="alert">
        <AlertTriangle size={20} />
        <div>
          <strong>{t('Hier ist ein Fehler aufgetreten.')}</strong>
          <p className="small">
            {t('Ihre Arbeit ist im Browser gespeichert. Versuchen Sie es erneut; hilft das nicht, sichern Sie das Projekt als Datei und laden Sie die Seite neu.')}
          </p>
          <p className="small muted">{error.message}</p>
          <div className="error-actions">
            <button className="primary small" onClick={this.reset}>
              <RotateCcw size={14} /> {t('Erneut versuchen')}
            </button>
            {!this.props.compact && (
              <button className="small" onClick={() => void exportProjectFile()}>
                <Save size={14} /> {t('Als Projektdatei sichern (.qcproj)')}
              </button>
            )}
            <button className="small" onClick={() => location.reload()}>
              <RefreshCw size={14} /> {t('Seite neu laden')}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
