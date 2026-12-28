using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace SmartServe.IntegrationTests;

/// <summary>
/// End-to-end tests for the Auth Service, hosted in-process against an
/// isolated SQLite database.
///
/// These exercise the real HTTP pipeline — routing, model binding, model
/// validation, JWT issuance, JWT bearer authentication and the permission
/// filter — not just the functions in isolation.
/// </summary>
public class AuthIntegrationTests : IClassFixture<AuthServiceFactory>
{
    private readonly AuthServiceFactory _factory;

    public AuthIntegrationTests(AuthServiceFactory factory)
    {
        _factory = factory;
    }

    private HttpClient CreateClient()
    {
        var client = _factory.CreateClient();
        client.BaseAddress = new Uri("http://localhost");
        return client;
    }

    /// <summary>Logs in as a seeded account and returns a client carrying the JWT.</summary>
    private async Task<HttpClient> ClientForRoleAsync(string email)
    {
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = TestUsers.Password,
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        var token = payload.GetProperty("token").GetString()!;

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private async Task SeedAsync()
    {
        // The fixture seeds once per test class; seeding twice would violate
        // the unique-email constraint, so this is idempotent by design.
        await _factory.SeedAsync();
    }

    // ==================================================================
    // Health
    // ==================================================================

    [Fact]
    public async Task The_health_endpoint_is_reachable_without_a_token()
    {
        var client = CreateClient();

        var response = await client.GetAsync("/health");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    // ==================================================================
    // Login — success and failure
    // ==================================================================

    [Fact]
    public async Task A_valid_credential_returns_a_token_and_the_user()
    {
        await SeedAsync();
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email = TestUsers.OwnerEmail,
            password = TestUsers.Password,
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.False(string.IsNullOrWhiteSpace(payload.GetProperty("token").GetString()));
        Assert.True(payload.GetProperty("expiresAt").GetDateTime() > DateTime.UtcNow);
        Assert.Equal("owner", payload.GetProperty("user").GetProperty("role").GetString());
    }

    [Fact]
    public async Task A_wrong_password_is_rejected_with_a_generic_message()
    {
        await SeedAsync();
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email = TestUsers.OwnerEmail,
            password = "WrongPassword1!",
        });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("invalid_credentials", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task An_unknown_email_is_rejected_with_the_same_message_as_a_wrong_password()
    {
        await SeedAsync();
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email = "nobody@test.smartserve.local",
            password = TestUsers.Password,
        });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        // The message must not reveal whether the account exists.
        Assert.Equal("invalid_credentials", payload.GetProperty("code").GetString());
        Assert.DoesNotContain("not found", payload.GetProperty("message").GetString()!.ToLowerInvariant());
    }

    [Fact]
    public async Task A_malformed_email_is_rejected_by_model_validation()
    {
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email = "not-an-email",
            password = TestUsers.Password,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_short_password_is_rejected_by_model_validation()
    {
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email = TestUsers.OwnerEmail,
            password = "short",
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task A_deactivated_account_cannot_sign_in()
    {
        await SeedAsync();

        // A dedicated account is used because deactivation is irreversible
        // here and the shared seeded accounts are needed by other tests.
        var owner = await ClientForRoleAsync(TestUsers.OwnerEmail);
        const string email = "deactivateme@test.smartserve.local";

        var invited = await owner.PostAsJsonAsync("/api/auth/users", new
        {
            name = "To Be Deactivated",
            email,
            role = "kitchen_staff",
            temporaryPassword = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.Created, invited.StatusCode);

        var users = await owner.GetFromJsonAsync<List<JsonElement>>("/api/auth/users");
        var target = users!.Single(u => u.GetProperty("email").GetString() == email);
        var targetId = target.GetProperty("id").GetString()!;

        var update = await owner.PutAsJsonAsync($"/api/auth/users/{targetId}", new
        {
            name = (string?)null,
            email = (string?)null,
            role = (string?)null,
            isActive = false,
        });

        Assert.Equal(HttpStatusCode.OK, update.StatusCode);

        // Now the deactivated account must not be able to sign in, even with
        // the correct password.
        var client = CreateClient();
        var login = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.Unauthorized, login.StatusCode);

        var payload = await login.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("account_deactivated", payload.GetProperty("code").GetString());
    }

    // ==================================================================
    // JWT bearer — 401 and 403
    // ==================================================================

    [Fact]
    public async Task A_protected_endpoint_without_a_token_returns_401()
    {
        var client = CreateClient();

        var response = await client.GetAsync("/api/auth/me");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("unauthorized", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_protected_endpoint_with_a_garbage_token_returns_401()
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "not.a.jwt");

        var response = await client.GetAsync("/api/auth/me");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_protected_endpoint_with_an_empty_bearer_returns_401()
    {
        var client = CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", string.Empty);

        var response = await client.GetAsync("/api/auth/me");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_token_signed_with_the_wrong_key_returns_401()
    {
        await SeedAsync();

        // Log in for real, then swap the signature for one produced with a
        // different key. The token is then well-formed but not trusted.
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);
        var token = client.DefaultRequestHeaders.Authorization!.Parameter!;

        var parts = token.Split('.');
        var forged = $"{parts[0]}.{parts[1]}.{new string('A', parts[2].Length)}";

        var forgedClient = CreateClient();
        forgedClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", forged);

        var response = await forgedClient.GetAsync("/api/auth/me");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_valid_token_reaches_the_callers_own_profile()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.ManagerEmail);

        var response = await client.GetAsync("/api/auth/me");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(TestUsers.ManagerEmail, payload.GetProperty("email").GetString());
        Assert.Equal("manager", payload.GetProperty("role").GetString());
    }

    // ==================================================================
    // Permission matrix — 403
    // ==================================================================

    [Fact]
    public async Task A_kitchen_staff_cannot_reach_the_owner_only_user_list()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.KitchenStaffEmail);

        var response = await client.GetAsync("/api/auth/users");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("forbidden", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_manager_cannot_reach_the_owner_only_user_list()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.ManagerEmail);

        var response = await client.GetAsync("/api/auth/users");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task A_storekeeper_cannot_reach_the_owner_only_user_list()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.StorekeeperEmail);

        var response = await client.GetAsync("/api/auth/users");

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task An_owner_can_reach_the_owner_only_user_list()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);

        var response = await client.GetAsync("/api/auth/users");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task A_manager_cannot_invite_a_user()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.ManagerEmail);

        var response = await client.PostAsJsonAsync("/api/auth/users", new
        {
            name = "New Person",
            email = "new@test.smartserve.local",
            role = "storekeeper",
            temporaryPassword = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task An_owner_can_invite_a_user_and_the_new_user_can_sign_in()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);

        // A unique address per run so a re-run against a persisted fixture
        // cannot collide with a previous invite.
        var email = $"invited-{Guid.NewGuid():N}@test.smartserve.local";

        var created = await client.PostAsJsonAsync("/api/auth/users", new
        {
            name = "Invited Person",
            email,
            role = "storekeeper",
            temporaryPassword = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);

        var newClient = CreateClient();
        var login = await newClient.PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.OK, login.StatusCode);

        var payload = await login.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(payload.GetProperty("user").GetProperty("mustResetPassword").GetBoolean());
    }

    [Fact]
    public async Task An_invalid_role_is_rejected_when_inviting()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);

        var response = await client.PostAsJsonAsync("/api/auth/users", new
        {
            name = "Bad Role",
            email = "badrole@test.smartserve.local",
            role = "superuser",
            temporaryPassword = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("invalid_role", payload.GetProperty("code").GetString());
    }

    // ==================================================================
    // Self-protection rules
    // ==================================================================

    [Fact]
    public async Task An_owner_cannot_deactivate_their_own_account()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);

        var users = await client.GetFromJsonAsync<List<JsonElement>>("/api/auth/users");
        var owner = users!.Single(u => u.GetProperty("email").GetString() == TestUsers.OwnerEmail);
        var ownerId = owner.GetProperty("id").GetString()!;

        var response = await client.PutAsJsonAsync($"/api/auth/users/{ownerId}", new
        {
            name = (string?)null,
            email = (string?)null,
            role = (string?)null,
            isActive = false,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("cannot_deactivate_self", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task An_owner_cannot_change_their_own_role_away_from_owner()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);

        var users = await client.GetFromJsonAsync<List<JsonElement>>("/api/auth/users");
        var owner = users!.Single(u => u.GetProperty("email").GetString() == TestUsers.OwnerEmail);
        var ownerId = owner.GetProperty("id").GetString()!;

        var response = await client.PutAsJsonAsync($"/api/auth/users/{ownerId}", new
        {
            name = (string?)null,
            email = (string?)null,
            role = "manager",
            isActive = (bool?)null,
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("owner_role_locked", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_non_owner_cannot_request_its_own_erasure_as_owner()
    {
        await SeedAsync();
        var client = await ClientForRoleAsync(TestUsers.OwnerEmail);

        // The owner role is explicitly not erasable (FR-AUTH-9).
        var response = await client.PostAsync("/api/auth/me/erasure", null);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("owner_not_erasable", payload.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_manager_can_request_its_own_erasure()
    {
        await SeedAsync();

        // Erasure deactivates the account, which would break every later test
        // that signs in as the manager. A dedicated throwaway account is
        // invited for this test instead, so the shared fixture stays intact.
        var owner = await ClientForRoleAsync(TestUsers.OwnerEmail);
        const string email = "erasable@test.smartserve.local";

        var invited = await owner.PostAsJsonAsync("/api/auth/users", new
        {
            name = "Erasable Person",
            email,
            role = "manager",
            temporaryPassword = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.Created, invited.StatusCode);

        var client = CreateClient();
        var login = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.OK, login.StatusCode);

        var token = (await login.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("token").GetString()!;

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var response = await client.PostAsync("/api/auth/me/erasure", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("erasure_requested", payload.GetProperty("code").GetString());

        // FR-ERS-2: sign-in stops immediately after the request.
        var relogin = await CreateClient().PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = "TempPass1!",
        });

        Assert.Equal(HttpStatusCode.Unauthorized, relogin.StatusCode);
    }

    // ==================================================================
    // The permission list echoed to the client matches the matrix
    // ==================================================================

    [Theory]
    [InlineData(TestUsers.OwnerEmail, "owner")]
    [InlineData(TestUsers.ManagerEmail, "manager")]
    [InlineData(TestUsers.KitchenStaffEmail, "kitchen_staff")]
    [InlineData(TestUsers.StorekeeperEmail, "storekeeper")]
    public async Task The_login_response_carries_the_roles_permissions(string email, string role)
    {
        await SeedAsync();
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = TestUsers.Password,
        });

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();
        var permissions = payload.GetProperty("user").GetProperty("grantedPermissions")
            .EnumerateArray().Select(p => p.GetString()!).ToHashSet(StringComparer.Ordinal);

        var expected = AuthService.Models.Permissions.ForRole(role);

        Assert.Equal(expected.OrderBy(p => p, StringComparer.Ordinal),
            permissions.OrderBy(p => p, StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(TestUsers.OwnerEmail, true)]
    [InlineData(TestUsers.ManagerEmail, true)]
    [InlineData(TestUsers.KitchenStaffEmail, false)]
    [InlineData(TestUsers.StorekeeperEmail, false)]
    public async Task The_login_response_reports_the_caller_cost_entitlement(string email, bool expected)
    {
        await SeedAsync();
        var client = CreateClient();

        var response = await client.PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = TestUsers.Password,
        });

        var payload = await response.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(expected, payload.GetProperty("user").GetProperty("canViewCosts").GetBoolean());
    }
}
