import { Link } from "react-router-dom";
import type { ChatError } from "../../lib/chatErrors";
import { AlertIcon, CloseIcon } from "../Icons";

interface ChatNoticesProps {
  reconnecting: boolean;
  error: ChatError | null;
  credentialError: boolean;
  useDefaultModelSetup: boolean;
  chatReturnTo: string;
  pendingSend: boolean;
  onRetryFailedSend: () => void;
  retryDisabled: boolean;
  showLoadRetry: boolean;
  onReloadConversation: () => void;
  streaming: boolean;
  onDismissError: () => void;
  activeProviderMissing: boolean;
  activeProviderName: string;
}

export function ChatNotices(props: ChatNoticesProps) {
  const {
    activeProviderMissing,
    activeProviderName,
    chatReturnTo,
    credentialError,
    error,
    onDismissError,
    onReloadConversation,
    onRetryFailedSend,
    pendingSend,
    reconnecting,
    retryDisabled,
    showLoadRetry,
    streaming,
    useDefaultModelSetup,
  } = props;
  return (
    <div className="chat-notices">
      {reconnecting ? (
        <div className="chat-error-wrap">
          <div className="reconnect-banner">
            <AlertIcon />
            <p>Connection lost. Reconnecting…</p>
          </div>
        </div>
      ) : error ? (
        <div className="chat-error-wrap">
          <div className="stream-error" role="alert">
            <div className="stream-error__copy">
              <AlertIcon />
              <p>{error.message}</p>
            </div>
            <div className="stream-error__actions">
              {credentialError ? (
                <Link
                  className="button button--primary button--compact"
                  to={
                    useDefaultModelSetup
                      ? "/settings#default-model"
                      : "/settings#provider-credentials"
                  }
                  state={{ returnTo: chatReturnTo }}
                >
                  {useDefaultModelSetup ? "Choose default model" : "Configure provider"}
                </Link>
              ) : pendingSend ? (
                <button
                  type="button"
                  className="button button--primary button--compact"
                  onClick={onRetryFailedSend}
                  disabled={retryDisabled}
                >
                  Try again
                </button>
              ) : showLoadRetry ? (
                <button
                  type="button"
                  className="button button--primary button--compact"
                  onClick={onReloadConversation}
                  disabled={streaming}
                >
                  Try again
                </button>
              ) : null}
              <button
                type="button"
                className="button button--quiet button--compact"
                onClick={onDismissError}
              >
                <CloseIcon />
                <span>Dismiss</span>
              </button>
            </div>
          </div>
        </div>
      ) : activeProviderMissing ? (
        <div className="chat-error-wrap">
          <div className="chat-onboarding" role="status">
            <p>
              <strong>
                {useDefaultModelSetup ? "Choose a default model" : "Connect a model provider"}
              </strong>
              <span>
                {useDefaultModelSetup
                  ? "Use a model from a provider you already connected."
                  : `Add an API key for ${activeProviderName} in Settings to get replies.`}
              </span>
            </p>
            <Link
              className="button button--primary button--compact"
              to={
                useDefaultModelSetup ? "/settings#default-model" : "/settings#provider-credentials"
              }
              state={{ returnTo: chatReturnTo }}
            >
              {useDefaultModelSetup ? "Choose default model" : "Set up provider"}
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
