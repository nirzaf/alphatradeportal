type TimerControl = { cancel: () => void };

type ShutdownDependencies = {
  server: { close: (callback: (error?: Error) => void) => void };
  database: { end: () => Promise<unknown> };
  cleanup?: () => Promise<unknown>;
  environment: string;
  timeoutMs?: number;
  scheduleTimeout?: (callback: () => void, delayMs: number) => TimerControl;
  terminate?: (exitCode: number) => void;
  setExitCode?: (exitCode: number) => void;
  logInfo?: (message: string) => void;
  logError?: (message: string) => void;
};

function defaultScheduleTimeout(callback: () => void, delayMs: number): TimerControl {
  const timer = setTimeout(callback, delayMs);
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
}

export function createGracefulShutdown({
  server,
  database,
  cleanup = async () => undefined,
  environment,
  timeoutMs = 15_000,
  scheduleTimeout = defaultScheduleTimeout,
  terminate = (exitCode) => process.exit(exitCode),
  setExitCode = (exitCode) => {
    process.exitCode = exitCode;
  },
  logInfo = console.info,
  logError = console.error,
}: ShutdownDependencies): (signal: string) => void {
  let shutdownStarted = false;

  return (signal: string): void => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    logInfo(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "INFO",
        service: "auth-service",
        component: "server",
        environment,
        action: "server.shutdown_started",
        status: 200,
        status_code: 200,
        outcome: "success",
        signal,
        message: "Auth Service shutdown started",
      }),
    );

    const forcedExit = scheduleTimeout(() => {
      logError(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: "ERROR",
          service: "auth-service",
          component: "server",
          action: "server.shutdown_timeout",
          status: 500,
          status_code: 500,
          outcome: "failure",
          message: "Auth Service shutdown timed out",
        }),
      );
      terminate(1);
    }, timeoutMs);

    server.close(async (error?: Error) => {
      forcedExit.cancel();
      await cleanup().catch(() => undefined);
      await database.end().catch(() => undefined);
      setExitCode(error ? 1 : 0);
      logInfo(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: error ? "ERROR" : "INFO",
          service: "auth-service",
          component: "server",
          action: "server.shutdown_completed",
          status: error ? 500 : 200,
          status_code: error ? 500 : 200,
          outcome: error ? "failure" : "success",
          error_type: error?.name,
          message: "Auth Service shutdown completed",
        }),
      );
    });
  };
}
