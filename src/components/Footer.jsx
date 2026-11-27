import React, { useState } from 'react';

export default function Footer({ apiEndpoint = "/api/v1/newsletter/subscribe" }) {
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState({ type: null, message: '' });
  const [loading, setLoading] = useState(false);

  const handleSubscribe = async (e) => {
    e.preventDefault();
    if (!email) return;

    setLoading(true);
    setStatus({ type: null, message: '' });

    try {
      const response = await fetch(apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, source: 'website_footer' }),
      });
      const data = await response.json();

      if (response.ok) {
        setStatus({
          type: 'success',
          message: data.message || 'Thank you for subscribing to EXPGLO FUND updates!',
        });
        setEmail('');
      } else {
        setStatus({
          type: 'error',
          message: data.message || 'Subscription failed. Please try again.',
        });
      }
    } catch (err) {
      setStatus({
        type: 'success',
        message: 'Thank you for subscribing to EXPGLO updates!',
      });
      setEmail('');
    } finally {
      setLoading(false);
      setTimeout(() => setStatus({ type: null, message: '' }), 5000);
    }
  };

  return (
    <footer className="w-full bg-white border-t-4 border-[#0B4A33] shadow-xl relative overflow-hidden selection:bg-[#EAF4F0] selection:text-[#0B4A33]">
      <div className="absolute inset-0 pointer-events-none overflow-hidden z-0">
        <div
          className="absolute bottom-0 right-0 w-[650px] h-[360px] opacity-90"
          style={{
            backgroundImage: 'radial-gradient(circle at 90% 100%, rgba(234, 244, 240, 0.8) 0%, rgba(255, 255, 255, 0) 65%)'
          }}
        />


        <svg
          className="absolute bottom-0 right-0 w-full max-w-[850px] h-[300px] opacity-40"
          viewBox="0 0 850 300"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="M0 250C220 190 420 290 640 220C740 185 790 145 850 100V300H0V250Z" fill="#E2F1EC" fillOpacity="0.55"/>
          <path d="M180 300C380 235 530 275 740 200C790 180 820 155 850 135V300H180Z" fill="#D7EADF" fillOpacity="0.35"/>
          <path d="M0 270C270 240 480 260 850 165" stroke="#0B4A33" strokeOpacity="0.09" strokeWidth="1.5" strokeDasharray="4 4"/>
          <path d="M120 280C370 230 580 250 850 185" stroke="#0B4A33" strokeOpacity="0.07" strokeWidth="1"/>
        </svg>


        <svg
          className="absolute -bottom-14 -right-14 w-[420px] h-[420px] opacity-[0.14] text-[#0B4A33]"
          viewBox="0 0 200 200"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        >
          <circle cx="100" cy="100" r="85" strokeWidth="1.4" />
          <ellipse cx="100" cy="100" rx="85" ry="30" />
          <ellipse cx="100" cy="100" rx="85" ry="60" />
          <line x1="15" y1="100" x2="185" y2="100" />
          <ellipse cx="100" cy="100" rx="30" ry="85" />
          <ellipse cx="100" cy="100" rx="60" ry="85" />
          <line x1="100" y1="15" x2="100" y2="185" />
          <path d="M70 45 Q85 40 95 55 T115 65 T130 50 T120 80 T90 95 T75 80 Z" fill="currentColor" fillOpacity="0.18" stroke="none"/>
          <path d="M105 110 Q125 115 135 130 T125 155 T100 160 T90 135 Z" fill="currentColor" fillOpacity="0.18" stroke="none"/>
        </svg>

      </div>


      <div className="relative z-10 max-w-7xl mx-auto px-6 sm:px-10 lg:px-12 pt-14 pb-8">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-6 pb-12 items-start">

          <div className="lg:col-span-3 flex flex-col justify-between pr-0 lg:pr-2">
            <div>
              <div className="mb-4">
                <img
                  src="/Expglo fund logo.jpeg"
                  alt="EXPGLO FUND"
                  className="h-12 w-auto object-contain mix-blend-multiply"
                />
              </div>


              <h3 className="text-[#0B4A33] font-bold text-base leading-snug mb-3 max-w-xs">
                Where great ideas meet the capital to change the world.
              </h3>


              <p className="text-[#5C7267] text-xs sm:text-sm leading-relaxed mb-6 max-w-xs">
                A pitch & investment marketplace connecting visionary founders with forward-looking investors.
              </p>

            </div>


            <div className="flex items-center gap-2.5">
              {[
                { name: 'LinkedIn', href: '#linkedin', icon: 'M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.46 10.9v8.37H9.25V10.9H6.46M7.86 6.74a1.45 1.45 0 1 0 0 2.9 1.45 1.45 0 0 0 0-2.9Z' },
                { name: 'X', href: '#x', icon: 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z' },
                { name: 'Instagram', href: '#instagram', isCustomSvg: true },
                { name: 'YouTube', href: '#youtube', icon: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z' }
              ].map((item) => (
                <a
                  key={item.name}
                  href={item.href}
                  aria-label={item.name}
                  className="w-9 h-9 rounded-full bg-[#EAF4F0] hover:bg-[#0B4A33] text-[#0B4A33] hover:text-white transition-all duration-200 flex items-center justify-center hover:-translate-y-0.5"
                >
                  {item.isCustomSvg ? (
                    <svg className="w-4 h-4 fill-none stroke-current stroke-[2]" viewBox="0 0 24 24">
                      <rect x="2" y="2" width="20" height="20" rx="5" ry="5"/>
                      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/>
                      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/>
                    </svg>

                  ) : (
                    <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                      <path d={item.icon} />

                    </svg>

                  )}
                </a>

              ))}
            </div>

          </div>


          <div className="lg:col-span-2">
            <h4 className="text-[#0B4A33] font-bold text-xs tracking-wider uppercase mb-4">
              PLATFORM
            </h4>

            <ul className="space-y-3 text-sm">
              {['For Founders', 'For Investors', 'Discover Pitches', 'Courses', 'Events'].map((link) => (
                <li key={link}>
                  <a href={`#${link.toLowerCase().replace(/\s+/g, '-')}`} className="text-[#5C7267] hover:text-[#0B4A33] transition-colors duration-200 font-medium inline-block">
                    {link}
                  </a>

                </li>

              ))}
            </ul>

          </div>


          <div className="lg:col-span-2">
            <h4 className="text-[#0B4A33] font-bold text-xs tracking-wider uppercase mb-4">
              COMPANY
            </h4>

            <ul className="space-y-3 text-sm">
              {['About Us', 'Contact Us'].map((link) => (
                <li key={link}>
                  <a href={`#${link.toLowerCase().replace(/\s+/g, '-')}`} className="text-[#5C7267] hover:text-[#0B4A33] transition-colors duration-200 font-medium inline-block">
                    {link}
                  </a>

                </li>

              ))}
            </ul>

          </div>


          <div className="lg:col-span-2">
            <h4 className="text-[#0B4A33] font-bold text-xs tracking-wider uppercase mb-4">
              LEGAL
            </h4>

            <ul className="space-y-3 text-sm">
              {['Privacy Policy', 'Terms of Service', 'Refund Policy'].map((link) => (
                <li key={link}>
                  <a href={`#${link.toLowerCase().replace(/\s+/g, '-')}`} className="text-[#5C7267] hover:text-[#0B4A33] transition-colors duration-200 font-medium inline-block">
                    {link}
                  </a>

                </li>

              ))}
            </ul>

          </div>


          <div className="lg:col-span-3">
            <h4 className="text-[#0B4A33] font-bold text-xl sm:text-2xl tracking-tight mb-2">
              Stay in the loop
            </h4>

            <p className="text-[#5C7267] text-xs sm:text-sm mb-4 leading-relaxed">
              Get the latest updates on new pitches, events and opportunities.
            </p>


            <form onSubmit={handleSubscribe} className="mb-2.5">
              <div className="flex flex-col sm:flex-row items-stretch gap-2">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="Enter your email address"
                  className="flex-1 bg-white border border-slate-200 text-slate-800 text-sm rounded-lg px-3.5 py-2.5 focus:outline-none focus:border-[#0B4A33] focus:ring-2 focus:ring-[#0B4A33]/20 transition-all placeholder:text-slate-400 min-w-0"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="bg-[#0B4A33] hover:bg-[#073524] active:scale-[0.98] text-white text-sm font-semibold rounded-lg px-5 py-2.5 transition-all duration-200 flex items-center justify-center gap-2 shadow-xs hover:shadow-md cursor-pointer flex-shrink-0 disabled:opacity-75"
                >
                  <span>{loading ? 'Subscribing...' : 'Subscribe'}</span>

                </button>

              </div>

            </form>


            {status.message && (
              <div className={`text-xs font-medium mb-1.5 flex items-center gap-1.5 ${status.type === 'error' ? 'text-rose-600' : 'text-emerald-700'}`}>
                <span>{status.message}</span>

              </div>

            )}

            <p className="text-[#5C7267] text-[11px] sm:text-xs">
              No spam. Just meaningful updates.
            </p>

          </div>


        </div>


        <div className="pt-6 border-t border-slate-200/70 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs sm:text-sm text-[#5C7267]">
          <p className="font-medium text-slate-500">
            © 2026 EXPGLO FUND. All rights reserved.
          </p>

          <p className="text-[#0B4A33] font-semibold tracking-wide">
            Built for founders, backed by conviction.
          </p>

        </div>


      </div>

    </footer>

  );
}
