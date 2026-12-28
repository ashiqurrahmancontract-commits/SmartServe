using System;

namespace AuthService.Models
{
    public class ErasureRequest
    {
        public int Id { get; set; }
        public string SubjectUserId { get; set; } = string.Empty;
        public DateTime RequestedAt { get; set; } = DateTime.UtcNow;
        public DateTime? ProcessedAt { get; set; }
        public string Status { get; set; } = "Pending"; // Pending, Processed, Rejected
        public string? ProcessedByUserId { get; set; }
    }
}
