using Microsoft.Extensions.Logging;

namespace SmartServe.IntegrationTests;

/// <summary>
/// A minimal file-backed logger.
///
/// Used only by the integration test host so that a server-side exception (for
/// example a SQL translation failure in the reporting queries) can be read
/// after the fact instead of being swallowed by the test's console output.
/// </summary>
public sealed class FileLoggerProvider : ILoggerProvider
{
    private readonly string _path;
    private readonly object _gate = new();

    public FileLoggerProvider(string path)
    {
        _path = path;
    }

    public ILogger CreateLogger(string categoryName) => new FileLogger(_path, _gate);

    public void Dispose()
    {
    }

    private sealed class FileLogger : ILogger
    {
        private readonly string _path;
        private readonly object _gate;

        public FileLogger(string path, object gate)
        {
            _path = path;
            _gate = gate;
        }

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Warning;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel))
            {
                return;
            }

            var line = $"{DateTime.UtcNow:HH:mm:ss.fff} [{logLevel}] {formatter(state, exception)}";

            if (exception is not null)
            {
                line += Environment.NewLine + exception;
            }

            lock (_gate)
            {
                try
                {
                    File.AppendAllText(_path, line + Environment.NewLine);
                }
                catch (IOException)
                {
                    // A logging failure must never fail a test.
                }
            }
        }
    }
}
