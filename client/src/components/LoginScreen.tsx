import { useState } from "react";
import { signInWithPopup } from "firebase/auth";
import { BookOpenCheck, FolderTree, GitBranch, Lock, MessageSquareText } from "lucide-react";
import { auth, googleProvider } from "../firebase";

export function LoginScreen() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sign-in failed.";
      if (!msg.includes("popup-closed-by-user")) {
        setError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFB] flex items-center justify-center p-6">
      <div className="max-w-4xl w-full grid grid-cols-1 md:grid-cols-12 bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="md:col-span-7 bg-zinc-950 text-white p-8 md:p-10 flex flex-col justify-between space-y-8">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-zinc-400 mb-3">
              <FolderTree className="w-4 h-4 text-zinc-200" />
              <span>DocuMind &middot; Vectorless RAG</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-balance">
              Read research papers through their concept tree.
            </h1>
            <p className="text-sm text-zinc-300 mt-3 leading-relaxed">
              Upload any PDF paper, report, or lecture notes. DocuMind builds a hierarchical concept
              tree, reasons over sections without vector chunking, and saves your workspace to your
              private account.
            </p>
          </div>

          <div className="space-y-4 text-sm text-zinc-200">
            <div className="flex items-start gap-3">
              <GitBranch className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-white">Interactive Concept Tree</div>
                <div className="text-xs text-zinc-400">
                  Explore nested sections, summaries, and live Vectorless RAG traversal paths.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <BookOpenCheck className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-white">Multi-Tab PDF Reader</div>
                <div className="text-xs text-zinc-400">
                  Switch across previously uploaded papers with one click on any citation.
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <MessageSquareText className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-white">Persistent Private Threads</div>
                <div className="text-xs text-zinc-400">
                  Conversations, trees, and benchmark runs are saved securely per user.
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="md:col-span-5 p-8 md:p-10 flex flex-col justify-center space-y-6">
          <div>
            <div className="w-10 h-10 rounded-xl bg-zinc-100 text-zinc-900 flex items-center justify-center mb-4">
              <Lock className="w-5 h-5" />
            </div>
            <h2 className="text-xl font-bold text-zinc-950">Sign in to DocuMind</h2>
            <p className="text-xs text-zinc-500 mt-1">
              Access your private paper library, concept trees, and saved chats.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={signingIn}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl border border-zinc-200 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-50 cursor-pointer transition"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            <span>{signingIn ? "Signing in..." : "Continue with Google"}</span>
          </button>

          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Secured by Firebase Authentication. Every document, tree node, and message is scoped to
            your account.
          </p>
        </div>
      </div>
    </div>
  );
}
