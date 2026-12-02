import { useState } from "react";
import { PageHeader } from "../../components/layout/PageHeader";
import { VoiceSessionPanel } from "../../components/voice/VoiceSessionPanel";
import { TranscriptMessage } from "../../components/voice/TranscriptMessage";
import { ConfirmationDialog } from "../../components/feedback/ConfirmationDialog";
import { Button } from "../../components/buttons/Button";
import { ProvenanceTag } from "../../components/data-display/ProvenanceTag";
import { useVoiceSession } from "../../hooks/useVoiceSession";
import { useToast } from "../../hooks/useToast";

const QUESTIONS = ["Which state the caller is in", "Date of the first complaint", "Any reference number", "Date of last meter reading"];

export function VoiceIntakePage() {
  const voice = useVoiceSession();
  const { show } = useToast();
  const [endOpen, setEndOpen] = useState(false);

  function endCall() {
    voice.end();
    setEndOpen(false);
    show("Simulated call ended. No audio was recorded");
  }

  return (
    <>
      <PageHeader
        title="Voice intake"
        subtitle="A simulated intake call. No real call is placed and no call audio is recorded. The facts gathered stay on this screen for this demo session only; they are not added to a case."
        breadcrumb={[{ label: "Voice intake" }]}
      />

      <div className="voice-grid">
        <div className="voice-main">
          <VoiceSessionPanel
            state={voice.state}
            muted={voice.muted}
            seconds={voice.seconds}
            onStart={voice.start}
            onToggleMute={() => {
              voice.toggleMute();
              show(voice.muted ? "Microphone on" : "Microphone muted");
            }}
            onEnd={() => setEndOpen(true)}
          />

          <section className="rule-section" aria-labelledby="transcript-heading">
            <h2 id="transcript-heading" className="section-title">
              Transcript
            </h2>
            {!voice.connected ? (
              <div className="idle-explainer">
                {voice.state === "Connecting" ? (
                  <p>
                    <b>Connecting to the simulated line.</b> The transcript will appear here once the caller is on the
                    line.
                  </p>
                ) : voice.state === "Failed" ? (
                  <p>
                    <b>No transcript.</b> The simulated call did not connect, so nothing was said.
                  </p>
                ) : (
                  <>
                    <p>
                      <b>The agent is ready.</b> When you start the simulated call, the agent greets the caller, asks
                      which state they are calling from, and records each fact with how sure it is.
                    </p>
                    <p className="muted">The transcript appears here once the call connects.</p>
                  </>
                )}
              </div>
            ) : (
              <div className="transcript" aria-live="polite">
                <TranscriptMessage speaker="Agent">
                  Which state are you calling from? Because that decides which regul—
                </TranscriptMessage>
                <p className="interrupt-note">Caller interrupted. Agent stopped mid-sentence.</p>
                <TranscriptMessage speaker="Caller">Sorry, it&apos;s Lagos, not Ogun. I mixed it up.</TranscriptMessage>
                <TranscriptMessage speaker="Agent">
                  Thanks. I&apos;ve changed Ogun to Lagos. Have you complained to your distribution company yet?
                </TranscriptMessage>
                {voice.state === "Processing" ? <p className="interrupt-note">Checking the regulator route…</p> : null}
                {voice.state === "Completed" ? (
                  <p className="interrupt-note">Call complete. No audio was recorded; the facts below stay here for review.</p>
                ) : null}
              </div>
            )}
          </section>

          <section className="test-panel" aria-labelledby="sim-heading">
            <div className="test-panel-head">
              <h2 id="sim-heading">Simulation controls</h2>
              <span className="badge badge-test">Testing only</span>
            </div>
            <p>
              These buttons trigger events so the demo can show every call state. They are not part of a real call.
              Buttons are only available when the event can happen; the timer only runs while the call is active.
            </p>
            <div className="test-panel-actions">
              <Button variant="alt" size="sm" onClick={voice.simulateProcessing} disabled={voice.state !== "Listening"}>
                Agent checks details
              </Button>
              <Button
                variant="alt"
                size="sm"
                onClick={voice.interrupt}
                disabled={voice.state !== "Speaking" && voice.state !== "Listening"}
              >
                Caller interrupts
              </Button>
              <Button variant="alt" size="sm" onClick={voice.simulateDrop} disabled={!voice.isActive}>
                Drop connection
              </Button>
              <Button
                variant="alt"
                size="sm"
                onClick={voice.simulateFailure}
                disabled={voice.state === "Idle" || voice.state === "Failed" || voice.state === "Completed"}
              >
                Fail the call
              </Button>
              <Button variant="alt" size="sm" onClick={voice.reset} disabled={voice.state === "Idle"}>
                Reset to idle
              </Button>
            </div>
          </section>
        </div>

        <aside className="voice-side">
          <section className="rule-section" aria-labelledby="facts-heading">
            <h2 id="facts-heading" className="section-title">
              Facts so far
            </h2>
            {voice.connected ? (
              <dl className="fact-rows">
                <div>
                  <dt>Category</dt>
                  <dd>
                    Disputed bill <ProvenanceTag provenance="reported" />
                  </dd>
                </div>
                <div>
                  <dt>State</dt>
                  <dd>
                    Lagos <del>Ogun</del> <ProvenanceTag provenance="confirmed" label="Corrected by caller" />
                  </dd>
                </div>
                <div>
                  <dt>Complaints made</dt>
                  <dd>
                    Two <ProvenanceTag provenance="reported" />
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="muted">
                No facts captured yet. Facts appear here as the caller gives them, each labelled with how sure we are.
              </p>
            )}
          </section>
          <section className="rule-section" aria-labelledby="ask-heading">
            <h2 id="ask-heading" className="section-title">
              {voice.connected ? "Still to ask" : "The agent will ask"}
            </h2>
            <ul className="plain-list">
              {(voice.connected ? QUESTIONS.slice(1) : QUESTIONS).map((q) => (
                <li key={q}>{q}</li>
              ))}
            </ul>
          </section>
        </aside>
      </div>

      <ConfirmationDialog
        open={endOpen}
        title="End this call?"
        body="VoxCase will save the facts gathered so far."
        confirmLabel="End call"
        cancelLabel="Keep talking"
        onConfirm={endCall}
        onCancel={() => setEndOpen(false)}
      />
    </>
  );
}
