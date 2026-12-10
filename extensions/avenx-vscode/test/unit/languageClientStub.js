// A stand-in for `vscode-languageclient/node`: a LanguageClient that starts
// and stops on the next tick and records what it was asked to do.
const { createEvent } = require('./vscodeStub');

const State = { Stopped: 1, Starting: 3, Running: 2 };
const TransportKind = { stdio: 0, ipc: 1, pipe: 2, socket: 3 };
const ErrorAction = { Continue: 1, Shutdown: 2 };
const CloseAction = { DoNotRestart: 1, Restart: 2 };

/** The library's DefaultErrorHandler: restart up to `maxRestartCount` times in 3 minutes. */
class DefaultErrorHandler {
  constructor(name, maxRestartCount) {
    this.name = name;
    this.maxRestartCount = maxRestartCount;
    this.restarts = [];
  }

  error(_error, _message, count) {
    return { action: count && count <= 3 ? ErrorAction.Continue : ErrorAction.Shutdown };
  }

  closed() {
    this.restarts.push(Date.now());

    if (this.restarts.length <= this.maxRestartCount) {
      return { action: CloseAction.Restart };
    }

    if (this.restarts[this.restarts.length - 1] - this.restarts[0] <= 3 * 60 * 1000) {
      return {
        action: CloseAction.DoNotRestart,
        message: `The ${this.name} server crashed ${this.maxRestartCount + 1} times in the last 3 minutes.`,
      };
    }

    this.restarts.shift();
    return { action: CloseAction.Restart };
  }
}

class RequestType {
  constructor(method) {
    this.method = method;
  }
}

class NotificationType {
  constructor(method) {
    this.method = method;
  }
}

/** A fresh `vscode-languageclient/node` stub; `stub.test` holds what happened. */
function createLanguageClientStub() {
  const test = {
    /** Every LanguageClient created, in order. */
    clients: [],
    /** The most clients that were starting or running at the same time. */
    maxAlive: 0,
    /** Set to an Error to make the next start() reject with it. */
    failNextStart: null,
    /** Set to an Error to make the next stop() reject with it. */
    failNextStop: null,
    /** What `initialize` answers. */
    initializeResult: {
      capabilities: { diagnosticProvider: { interFileDependencies: true } },
      serverInfo: { name: 'avenx-language-server', version: '0.1.0' },
    },
    /** Handlers for sendRequest, by method. */
    requests: {},
    /** What the library would show itself after a crash the error handler did not handle. */
    closeMessages: [],
    alive() {
      return test.clients.filter((client) => client.state !== State.Stopped).length;
    },
  };

  class LanguageClient {
    constructor(id, name, serverOptions, clientOptions) {
      this.id = id;
      this.name = name;
      this.serverOptions = serverOptions;
      this.clientOptions = clientOptions;
      this.state = State.Stopped;
      this.initializeResult = undefined;
      this.stopTimeouts = [];
      this.notificationHandlers = new Map();
      this.onDidChangeState = createEvent();
      test.clients.push(this);
    }

    setState(state) {
      const oldState = this.state;
      this.state = state;
      test.maxAlive = Math.max(test.maxAlive, test.alive());
      this.onDidChangeState.fire({ oldState, newState: state });
    }

    async start() {
      this.setState(State.Starting);
      await new Promise(setImmediate);

      if (test.failNextStart) {
        const error = test.failNextStart;
        test.failNextStart = null;
        this.setState(State.Stopped);
        throw error;
      }

      this.initializeResult = test.initializeResult;
      this.setState(State.Running);
    }

    async stop(timeout) {
      this.stopTimeouts.push(timeout);
      await new Promise(setImmediate);

      if (test.failNextStop) {
        const error = test.failNextStop;
        test.failNextStop = null;
        this.setState(State.Stopped);
        throw error;
      }

      this.setState(State.Stopped);
    }

    createDefaultErrorHandler(maxRestartCount = 4) {
      return new DefaultErrorHandler(this.name, maxRestartCount);
    }

    /**
     * The server process exits on its own: like the library, asks
     * `errorHandler.closed()`, then restarts or stops. When it stops and the
     * handler did not handle it, the library shows an error notification:
     * recorded in `test.closeMessages`.
     */
    async crash() {
      const result = await this.clientOptions.errorHandler.closed();

      if (result.action === CloseAction.DoNotRestart) {
        if (!result.handled) {
          test.closeMessages.push(result.message);
        }

        this.setState(State.Stopped);
        return;
      }

      this.setState(State.Stopped);
      await this.start();
    }

    isRunning() {
      return this.state === State.Running;
    }

    onNotification(type, handler) {
      this.notificationHandlers.set(type.method, handler);
      return { dispose: () => this.notificationHandlers.delete(type.method) };
    }

    async sendRequest(type, params) {
      const handler = test.requests[type.method];

      if (!handler) {
        throw new Error(`Unhandled request ${type.method}`);
      }

      return handler(params);
    }
  }

  return { CloseAction, ErrorAction, LanguageClient, NotificationType, RequestType, State, TransportKind, test };
}

module.exports = { createLanguageClientStub };
