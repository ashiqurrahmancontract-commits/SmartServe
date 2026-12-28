// Each service exposes a `public partial class Program` in its own namespace
// so the integration test host can reference it. The aliases below
// disambiguate the three, and live in one file so the mapping is visible in a
// single place.
global using AuthProgram = AuthService.Program;
global using InventoryProgram = InventoryService.Program;
global using ReportingProgram = ReportingService.Program;
