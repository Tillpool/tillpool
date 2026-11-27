// Disposable test launcher. Windows cannot directly execute the POSIX .mjs fixtures.
// A Job Object ensures terminating this fixture also closes its Node child and pipes.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

class SyntheticRunner {
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcesses;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters { public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes; }
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits {
        public BasicLimits Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, uint size);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static string Quote(string value) {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') result.Append('\\', slashes * 2 + 1);
            else result.Append('\\', slashes);
            slashes = 0;
            result.Append(c);
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }
    static void Input(Process child) {
        try {
            var input = Console.OpenStandardInput();
            var destination = child.StandardInput.BaseStream;
            var buffer = new byte[4096];
            int count;
            while ((count = input.Read(buffer, 0, buffer.Length)) > 0) {
                destination.Write(buffer, 0, count);
                // Small JSON-RPC messages must reach the child before stdin closes.
                destination.Flush();
            }
            child.StandardInput.Close();
        } catch (IOException) { /* A cancelled fixture may close its input first. */ }
        catch (ObjectDisposedException) { /* The fixture may already have exited. */ }
    }
    static int Main(string[] args) {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Exception("Could not create the synthetic process job.");
        try {
            var limits = new ExtendedLimits();
            limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits)))
                throw new Exception("Could not configure the synthetic process job.");
            string script = Path.ChangeExtension(Process.GetCurrentProcess().MainModule.FileName, ".mjs");
            var start = new ProcessStartInfo(__NODE_EXECUTABLE__, Quote(script) + " " + String.Join(" ", Array.ConvertAll(args, Quote)));
            start.UseShellExecute = false;
            start.CreateNoWindow = true;
            start.RedirectStandardInput = true;
            start.RedirectStandardOutput = true;
            start.RedirectStandardError = true;
            using (var child = Process.Start(start)) {
                if (!AssignProcessToJobObject(job, child.Handle) && !child.HasExited) {
                    child.Kill();
                    throw new Exception("Could not attach the synthetic process job.");
                }
                // Explicit pipes work even when Node's parent handles are not inheritable.
                // Console streams can implement async reads synchronously on .NET Framework.
                // Start every pump on a background thread before waiting for any input or exit.
                Task.Run(() => Input(child));
                Task output = Task.Run(() => child.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput()));
                Task error = Task.Run(() => child.StandardError.BaseStream.CopyTo(Console.OpenStandardError()));
                child.WaitForExit();
                Task.WaitAll(output, error);
                return child.ExitCode;
            }
        } finally { CloseHandle(job); }
    }
}
