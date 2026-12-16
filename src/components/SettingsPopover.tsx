import React from 'react';
import { PlayerSettings } from '../types';

interface SettingsPopoverProps {
  settings: PlayerSettings;
  onChange: (next: PlayerSettings) => void;
}

export const SettingsPopover: React.FC<SettingsPopoverProps> = ({
  settings,
  onChange,
}) => {
  return (
    <div className="popover-panel settings-popover" role="dialog" aria-label="Configuración">
      <div className="popover-header">Configuración</div>

      <label className="setting-row">
        <div className="setting-copy">
          <span className="setting-label">Mostrar porcentaje de trazado</span>
          <span className="setting-sub">Insignia discreta sobre el lienzo</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.showDrawingPercent}
          className={`glass-switch ${settings.showDrawingPercent ? 'is-on' : ''}`}
          onClick={() =>
            onChange({
              ...settings,
              showDrawingPercent: !settings.showDrawingPercent,
            })
          }
        >
          <span className="glass-switch-thumb" />
        </button>
      </label>

      <div className="setting-group">
        <span className="setting-label">Estilo de portada dibujada</span>
        <div className="segmented-control">
          <button
            type="button"
            className={`seg-btn ${settings.drawingStyle === 'faithful' ? 'is-selected' : ''}`}
            onClick={() => onChange({ ...settings, drawingStyle: 'faithful' })}
          >
            Ilustración fiel
          </button>
          <button
            type="button"
            className={`seg-btn ${settings.drawingStyle === 'vector' ? 'is-selected' : ''}`}
            onClick={() => onChange({ ...settings, drawingStyle: 'vector' })}
          >
            Trazo vectorial
          </button>
        </div>
      </div>

      <label className="setting-row">
        <div className="setting-copy">
          <span className="setting-label">Vinilo giratorio</span>
          <span className="setting-sub">Disco animado detrás de la portada</span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.spinningVinyl}
          className={`glass-switch ${settings.spinningVinyl ? 'is-on' : ''}`}
          onClick={() =>
            onChange({
              ...settings,
              spinningVinyl: !settings.spinningVinyl,
            })
          }
        >
          <span className="glass-switch-thumb" />
        </button>
      </label>

      <div className="setting-group">
        <span className="setting-label">Fondo ambiental dinámico</span>
        <div className="segmented-control">
          {(['subtle', 'balanced', 'vivid'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`seg-btn ${settings.ambientIntensity === lvl ? 'is-selected' : ''}`}
              onClick={() => onChange({ ...settings, ambientIntensity: lvl })}
            >
              {lvl === 'subtle'
                ? 'Sutil'
                : lvl === 'balanced'
                ? 'Equilibrado'
                : 'Intenso'}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
