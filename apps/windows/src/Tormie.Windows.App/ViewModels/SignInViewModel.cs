using Microsoft.UI.Xaml;
using Tormie.Windows.App.Infrastructure;
using Tormie.Windows.Core.Contracts;

namespace Tormie.Windows.App.ViewModels;

public sealed class SignInViewModel : ObservableObject
{
    private readonly IWorkspaceController _controller;
    private readonly LocalSettings _settings;

    private string _origin = "https://api.tormie.com";
    private string _email = string.Empty;
    private string _password = string.Empty;
    private string _errorMessage = string.Empty;
    private string _statusMessage = string.Empty;
    private bool _isBusy;
    private bool _serviceUnreachable;

    public SignInViewModel(IWorkspaceController controller, LocalSettings settings)
    {
        _controller = controller;
        _settings = settings;
        _origin = settings.GetString("origin") ?? _origin;
        SignInCommand = new AsyncRelayCommand(SignInAsync);
        CreateAccountCommand = new AsyncRelayCommand(CreateAccountAsync);
        RetryCommand = new AsyncRelayCommand(SignInAsync);
    }

    /// <summary>Raised when the service accepted the credentials.</summary>
    public event EventHandler<AuthOutcome>? Succeeded;

    public AsyncRelayCommand SignInCommand { get; }

    public AsyncRelayCommand CreateAccountCommand { get; }

    public AsyncRelayCommand RetryCommand { get; }

    public string Origin
    {
        get => _origin;
        set => SetProperty(ref _origin, value);
    }

    public string Email
    {
        get => _email;
        set
        {
            if (SetProperty(ref _email, value))
            {
                ClearError();
            }
        }
    }

    public string Password
    {
        get => _password;
        set
        {
            if (SetProperty(ref _password, value))
            {
                ClearError();
            }
        }
    }

    public string ErrorMessage
    {
        get => _errorMessage;
        private set
        {
            if (SetProperty(ref _errorMessage, value))
            {
                OnPropertyChanged(nameof(HasError));
                OnPropertyChanged(nameof(ErrorVisibility));
            }
        }
    }

    public bool HasError => !string.IsNullOrEmpty(ErrorMessage);

    public Visibility ErrorVisibility => HasError ? Visibility.Visible : Visibility.Collapsed;

    public string StatusMessage
    {
        get => _statusMessage;
        private set
        {
            if (SetProperty(ref _statusMessage, value))
            {
                OnPropertyChanged(nameof(HasStatus));
                OnPropertyChanged(nameof(StatusVisibility));
            }
        }
    }

    public bool HasStatus => !string.IsNullOrEmpty(StatusMessage);

    public Visibility StatusVisibility => HasStatus ? Visibility.Visible : Visibility.Collapsed;

    public bool IsBusy
    {
        get => _isBusy;
        private set => SetProperty(ref _isBusy, value);
    }

    public bool ServiceUnreachable
    {
        get => _serviceUnreachable;
        private set
        {
            if (SetProperty(ref _serviceUnreachable, value))
            {
                OnPropertyChanged(nameof(RetryVisibility));
            }
        }
    }

    public Visibility RetryVisibility => ServiceUnreachable ? Visibility.Visible : Visibility.Collapsed;

    private void ClearError()
    {
        ErrorMessage = string.Empty;
        ServiceUnreachable = false;
    }

    private async Task SignInAsync()
    {
        await RunAsync(() => _controller.SignInAsync(Origin.Trim(), Email.Trim(), Password));
    }

    private async Task CreateAccountAsync()
    {
        await RunAsync(() => _controller.RegisterAsync(Origin.Trim(), Email.Trim(), Password));
    }

    private async Task RunAsync(Func<Task<AuthOutcome>> action)
    {
        if (IsBusy)
        {
            return;
        }

        IsBusy = true;
        ErrorMessage = string.Empty;
        StatusMessage = string.Empty;

        try
        {
            var outcome = await action();
            if (outcome.Success)
            {
                _settings.SetString("origin", Origin.Trim());
                StatusMessage = "Signed in.";
                Succeeded?.Invoke(this, outcome);
            }
            else
            {
                ErrorMessage = outcome.Message ?? "The service refused the sign-in.";
                ServiceUnreachable = outcome.ErrorCode == "transport";
                if (ServiceUnreachable)
                {
                    StatusMessage = "The service could not be reached. The email field stays editable so you can retry.";
                }
            }
        }
        catch (Exception ex)
        {
            ErrorMessage = ex.Message;
            ServiceUnreachable = true;
            StatusMessage = "The service could not be reached. The email field stays editable so you can retry.";
        }
        finally
        {
            IsBusy = false;
        }
    }
}
