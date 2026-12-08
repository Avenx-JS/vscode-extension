// A stand-in for `vscode-languageclient/node`: a LanguageClient that starts
// and stops on the next tick and records what it was asked to do.
const { createEvent } = require('./vscodeStub');

const State = { Stopped: 1, Starting: 3, Running: 2 };
const TransportKind = { stdio: 0, ipc: 1, pipe: 2, socket: 3 };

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

  return { LanguageClient, NotificationType, RequestType, State, TransportKind, test };
}

module.exports = { createLanguageClientStub };
