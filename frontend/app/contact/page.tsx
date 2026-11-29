"use client";

import { contactEvent, leadEvent } from "@/lib/google-tag-manager";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Mail,
  Phone,
  User,
  MessageSquare,
  Send,
  MapPin,
  Shield,
} from "lucide-react";
import { useCommonMutationApi } from "@/api-hooks/use-api-mutation";
import { toast } from "sonner";
import {
  loadCaptchaEnginge,
  LoadCanvasTemplate,
  validateCaptcha,
} from "react-simple-captcha";

export default function ContactPage() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    mobile: "",
    description: "",
  });
  const [captchaInput, setCaptchaInput] = useState("");

  // Load captcha on component mount
  useEffect(() => {
    loadCaptchaEnginge(6);
  }, []);

  // Submit contact mutation
  const contactMutation = useCommonMutationApi({
    method: "POST",
    url: "/contact",
    successMessage: "আপনার বার্তা সফলভাবে পাঠানো হয়েছে",
    onSuccess: (data) => {
      leadEvent(String(data._id));
      setFormData({ name: "", email: "", mobile: "", description: "" });
      setCaptchaInput("");
      loadCaptchaEnginge(6); // Reload captcha
    },
  });

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    // Validation
    if (
      !formData.name.trim() ||
      !formData.email.trim() ||
      !formData.mobile.trim() ||
      !formData.description.trim()
    ) {
      toast.error("সকল ফিল্ড পূরণ করুন");
      return;
    }

    if (formData.mobile.length < 11) {
      toast.error("সঠিক হোয়াটসঅ্যাপ নাম্বার দিন");
      return;
    }

    // CAPTCHA validation
    if (!captchaInput.trim()) {
      toast.error("অনুগ্রহ করে CAPTCHA লিখুন");
      return;
    }

    if (validateCaptcha(captchaInput) !== true) {
      toast.error("CAPTCHA সঠিক নয়। আবার চেষ্টা করুন");
      setCaptchaInput("");
      loadCaptchaEnginge(6); // Reload captcha
      return;
    }

    // Submit form
    void contactEvent("form");
    contactMutation.mutate(formData);
  };

  return (
    <div className="min-h-screen bg-white py-12 sm:py-16 px-4 w-full">
      <div className="container max-w-6xl mx-auto">
        {/* Header */}
        <div className="text-center mb-12 sm:mb-16">
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold text-gray-900 mb-4">
            যোগাযোগ করুন
          </h1>
          <div className="w-24 h-1 bg-pink-600 mx-auto rounded-full mb-6"></div>
          <p className="text-base sm:text-lg lg:text-xl text-gray-600 max-w-2xl mx-auto">
            আমরা আপনার সেবায় সর্বদা প্রস্তুত। যেকোনো প্রশ্ন বা সহায়তার জন্য
            আমাদের সাথে যোগাযোগ করুন
          </p>
        </div>

        <div className="grid lg:grid-cols-3 gap-8 sm:gap-12">
          {/* Contact Information */}
          <div className="lg:col-span-1 space-y-6">
            <Card className="border shadow-none border-gray-50">
              <CardHeader>
                <CardTitle className="text-xl font-bold text-gray-900">
                  যোগাযোগের তথ্য
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Email */}
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-pink-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Mail className="h-6 w-6 text-pink-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 mb-1">
                      ইমেইল
                    </h3>
                    <a
                      href="mailto:niqahabd@gmail.com"
                      className="text-sm text-gray-600 hover:text-pink-600 transition-colors"
                    >
                      niqahabd@gmail.com
                    </a>
                  </div>
                </div>

                {/* Phone Numbers */}
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-pink-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Phone className="h-6 w-6 text-pink-600" />
                  </div>
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-gray-900 mb-2">
                      ফোন ও WhatsApp
                    </h3>
                    {/* General Inquiries */}
                    <div>
                      <p className="text-xs text-gray-500 mb-1">
                        পেমেন্ট ও সাধারণ জিজ্ঞাসা — শুধু কল
                      </p>
                      <a
                        href="tel:+8801748919251"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-gray-600 hover:text-pink-600 transition-colors"
                      >
                        01748919251
                      </a>
                    </div>
                    {/* For Grooms */}
                    <div>
                      <p className="text-xs text-gray-500 mb-1">
                        পাত্রদের জন্য
                      </p>
                      <a
                        href="https://wa.me/8801927877581"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-gray-600 hover:text-pink-600 transition-colors"
                      >
                        WhatsApp: 01927877581
                      </a><a className="block text-sm text-pink-600" href="tel:+8801927877581">কল করুন: 01927877581</a>
                    </div>
                    {/* For Brides */}
                    <div>
                      <p className="text-xs text-gray-500 mb-1">
                        পাত্রীদের জন্য
                      </p>
                      <a
                        href="https://wa.me/8801610371038"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-gray-600 hover:text-pink-600 transition-colors"
                      >
                        WhatsApp: 01610371038
                      </a><a className="block text-sm text-pink-600" href="tel:+8801610371038">কল করুন: 01610371038</a>
                    </div>
                  </div>
                </div>

                {/* Address */}
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-pink-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <MapPin className="h-6 w-6 text-pink-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 mb-1">
                      ঠিকানা
                    </h3>
                    <p className="text-sm text-gray-600">
                      Sylhet, Bishwanath, Dashghar
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Office Hours */}
            <Card className="border shadow-none border-gray-50">
              <CardHeader>
                <CardTitle className="text-xl font-bold text-gray-900">
                  অফিস সময়
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">শনি - বৃহস্পতি </span>
                  <span className="font-semibold text-gray-900">
                    সকাল ০৯:০০ - রাত ০৯:০০
                  </span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600">শুক্রবার </span>
                  <span className="font-semibold text-gray-900">অফিস বন্ধ; জরুরি প্রয়োজনে কল করুন</span>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Contact Form */}
          <div className="lg:col-span-2">
            <Card className="border shadow-none border-gray-50">
              <CardHeader>
                <CardTitle className="text-2xl font-bold text-gray-900">
                  আমাদের লিখুন
                </CardTitle>
                <p className="text-sm text-gray-600 mt-2">
                  নিচের ফর্মটি পূরণ করুন। আমরা শীঘ্রই আপনার সাথে যোগাযোগ করব।
                </p>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit} className="space-y-6">
                  {/* Name */}
                  <div className="space-y-2">
                    <Label
                      htmlFor="name"
                      className="text-sm font-semibold text-gray-900"
                    >
                      আপনার নাম <span className="text-red-500">*</span>
                    </Label>
                    <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <Input
                        id="name"
                        name="name"
                        type="text"
                        placeholder="আপনার পূর্ণ নাম লিখুন"
                        value={formData.name}
                        onChange={handleChange}
                        required
                        maxLength={100}
                        className="pl-10 h-12 border-2 border-gray-200 focus:border-pink-500 focus:ring-0"
                      />
                    </div>
                  </div>

                  {/* Email */}
                  <div className="space-y-2">
                    <Label
                      htmlFor="email"
                      className="text-sm font-semibold text-gray-900"
                    >
                      ইমেইল <span className="text-red-500">*</span>
                    </Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <Input
                        id="email"
                        name="email"
                        type="email"
                        placeholder="example@email.com"
                        value={formData.email}
                        onChange={handleChange}
                        required
                        className="pl-10 h-12 border-2 border-gray-200 focus:border-pink-500 focus:ring-0"
                      />
                    </div>
                  </div>

                  {/* Mobile */}
                  <div className="space-y-2">
                    <Label
                      htmlFor="mobile"
                      className="text-sm font-semibold text-gray-900"
                    >
                      হোয়াটসঅ্যাপ নাম্বার <span className="text-red-500">*</span>
                    </Label>
                    <div className="relative">
                      <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
                      <Input
                        id="mobile"
                        name="mobile"
                        type="tel"
                        placeholder="01712345678"
                        value={formData.mobile}
                        onChange={handleChange}
                        required
                        maxLength={15}
                        className="pl-10 h-12 border-2 border-gray-200 focus:border-pink-500 focus:ring-0"
                      />
                    </div>
                  </div>

                  {/* Description */}
                  <div className="space-y-2">
                    <Label
                      htmlFor="description"
                      className="text-sm font-semibold text-gray-900"
                    >
                      বার্তা <span className="text-red-500">*</span>
                    </Label>
                    <div className="relative">
                      <MessageSquare className="absolute left-3 top-3 h-5 w-5 text-gray-400" />
                      <Textarea
                        id="description"
                        name="description"
                        placeholder="আপনার বার্তা লিখুন..."
                        value={formData.description}
                        onChange={handleChange}
                        required
                        maxLength={1000}
                        rows={6}
                        className="pl-10 pt-3 resize-none border-2 border-gray-200 focus:border-pink-500 focus:ring-0"
                      />
                    </div>
                    <p className="text-xs text-gray-500 text-right">
                      {formData.description.length}/1000
                    </p>
                  </div>

                  {/* CAPTCHA */}
                  <div className="space-y-3">
                    <Label className="text-sm font-semibold text-gray-900 flex items-center gap-2">
                      <Shield className="h-4 w-4 text-pink-600" />
                      যাচাইকরণ <span className="text-red-500">*</span>
                    </Label>

                    {/* CAPTCHA Canvas */}
                    <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg border-2 border-gray-200">
                      <div className="captcha-canvas">
                        <LoadCanvasTemplate />
                      </div>
                    </div>

                    {/* CAPTCHA Input */}
                    <Input
                      type="text"
                      placeholder="উপরের কোডটি লিখুন"
                      value={captchaInput}
                      onChange={(e) => setCaptchaInput(e.target.value)}
                      required
                      className="h-12 border-2 border-gray-200 focus:border-pink-500 focus:ring-0"
                    />
                  </div>

                  {/* Submit Button */}
                  <Button
                    type="submit"
                    disabled={contactMutation.isPending}
                    className="w-full h-12 bg-pink-600 hover:bg-pink-700 text-white font-semibold text-base"
                  >
                    {contactMutation.isPending ? (
                      <div className="flex items-center gap-2">
                        <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        পাঠানো হচ্ছে...
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Send className="h-5 w-5" />
                        বার্তা পাঠান
                      </div>
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {/* Custom Styles for CAPTCHA */}
      <style jsx global>{`
        .captcha-canvas canvas {
          border-radius: 8px;
          border: 2px solid #e5e7eb;
        }
      `}</style>
    </div>
  );
}
