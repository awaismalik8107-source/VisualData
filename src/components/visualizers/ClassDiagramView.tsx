import React from 'react';
import type { StaticAnalysisResult } from '../../utils/staticAnalyzer';

interface Props {
  analysis: StaticAnalysisResult;
}

/**
 * Separate Class Blueprint & Inheritance View.
 * Clearly distinguishes static class/struct definitions from runtime heap/stack instances.
 */
export const ClassDiagramView: React.FC<Props> = ({ analysis }) => {
  if (analysis.classes.length === 0) {
    return (
      <div className="viz-section">
        <div className="viz-section-title">Class Blueprints &amp; Inheritance</div>
        <div className="viz-section-body" style={{ color: 'var(--text-muted)' }}>
          No <span className="mono">class</span> or <span className="mono">struct</span> definitions found in current source.
        </div>
      </div>
    );
  }

  return (
    <div className="viz-section">
      <div className="viz-section-title">
        <span>Class Definitions &amp; Inheritance (Static Blueprints — Not Runtime Instances)</span>
        <span className="mono">{analysis.classes.length} type(s)</span>
      </div>
      <div className="viz-section-body" style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
        {analysis.classes.map((cls) => (
          <div
            key={cls.name}
            style={{
              minWidth: 210,
              border: '1px solid var(--border-strong)',
              borderRadius: 3,
              background: 'var(--bg-panel)',
              fontFamily: 'var(--font-mono)',
              fontSize: 11,
            }}
          >
            <div
              style={{
                padding: '6px 10px',
                background: 'var(--bg-elevated)',
                borderBottom: '1px solid var(--border-strong)',
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <strong>
                {cls.kind} {cls.name}
              </strong>
              <span style={{ color: 'var(--text-muted)' }}>L{cls.line}</span>
            </div>

            {cls.baseClasses.length > 0 && (
              <div
                style={{
                  padding: '4px 10px',
                  borderBottom: '1px solid var(--border)',
                  color: 'var(--text-secondary)',
                  fontSize: 10,
                }}
              >
                extends ──▷ {cls.baseClasses.join(', ')}
              </div>
            )}

            <div style={{ padding: '6px 10px', borderBottom: '1px solid var(--border)' }}>
              {cls.attributes.length === 0 ? (
                <span style={{ color: 'var(--text-muted)' }}>no fields</span>
              ) : (
                cls.attributes.map((a) => (
                  <div key={a.name} style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                    <span>
                      {a.access === 'public' ? '+' : a.access === 'protected' ? '#' : '-'} {a.name}
                    </span>
                    <span style={{ color: 'var(--text-muted)' }}>{a.type}</span>
                  </div>
                ))
              )}
            </div>

            {(cls.constructors.length > 0 || cls.hasDestructor) && (
              <div style={{ padding: '5px 10px', color: 'var(--text-secondary)', fontSize: 10 }}>
                {cls.constructors.map((c, i) => (
                  <div key={i}>+ {c}</div>
                ))}
                {cls.hasDestructor && <div>+ ~{cls.name}()</div>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
